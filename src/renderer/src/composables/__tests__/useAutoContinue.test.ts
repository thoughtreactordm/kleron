import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  setupHarness,
  streamEvent,
  streamTerminal,
  type ApiMock
} from '@renderer/stores/__tests__/_harness'
import { useChatStore, type QueuedChatMessage } from '@renderer/stores/chat'
import { destroyStdoutParser, initStdoutParser } from '@renderer/utils/stdoutParser'
import type { AgentConfig, ChatMessage } from '@renderer/types'
import type { ChatPlacement } from '@shared/chatPlacement'
import { AUTO_CONTINUE_LIMIT, AUTO_CONTINUE_WAIT_MS } from '@shared/autoContinue'

const PLACE: ChatPlacement = { cwd: '/proj', reason: 'fafo', at: 0 }
const next = vi.hoisted(() => ({ place: null as unknown }))
const diag = vi.hoisted(() => vi.fn())
vi.mock('@renderer/diagnostics/install', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@renderer/diagnostics/install')>()),
  diagEvent: diag
}))
vi.mock('@renderer/composables/useKickoff', () => ({
  useKickoff: () => ({
    kickoff: vi.fn(),
    knownPlacement: () => next.place,
    resolvePlacement: vi.fn(async () => next.place)
  })
}))
vi.mock('@renderer/composables/useAgentConfig', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@renderer/composables/useAgentConfig')>()),
  usesStreamSession: () => true
}))

import { useQueueDrain } from '../useChatSend'
import { autoContinueWait, switchAutoContinue, useAutoContinue } from '../useAutoContinue'

const AGENT = {
  id: 'claude',
  label: 'Claude',
  brand: 'claude',
  supportsResume: true
} as AgentConfig
const KIRO = { id: 'kiro', label: 'Kiro', brand: 'kiro', supportsResume: true } as AgentConfig
let seq = 0

describe('useAutoContinue', () => {
  let CONV: string
  let TERM: string
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>
  let undo: () => void
  let agent: AgentConfig

  const sends = (): string[] =>
    vi
      .mocked(h.api.claudeStreamSendUser as (id: string, text: string) => unknown)
      .mock.calls.map(([, text]) => text)
  const notices = (): string[] =>
    vi.mocked(h.api.notify as (r: { title: string }) => void).mock.calls.map(([r]) => r.title)
  const decision = (): Record<string, unknown> =>
    diag.mock.calls.findLast(([tag]) => tag === 'chat:auto-continue')?.[2]
  const marker = (): ChatMessage | undefined =>
    chat.getMessagesFor(CONV).findLast((m) => m.parts?.some((p) => p.type === 'cut-off'))
  const wait = (ms = AUTO_CONTINUE_WAIT_MS): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

  function startTurn(): void {
    h.emitParserEvent(streamEvent('turn:start', TERM, { sessionId: 'sess-1' }))
    h.emitParserEvent(streamEvent('agent:reasoning', TERM, { content: 'half an ans' }))
  }
  async function die(errorCode?: 'oom-kill' | 'none'): Promise<void> {
    startTurn()
    await wait(50)
    h.emitParserEvent(
      streamEvent('agent:error', TERM, {
        message: 'gone',
        errorCode: errorCode === 'none' ? undefined : (errorCode ?? 'process-died')
      })
    )
    await wait(0)
  }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    diag.mockClear()
    CONV = `conv-auto-${++seq}`
    TERM = streamTerminal(CONV)
    h = setupHarness()
    h.api.gitHeadSha = vi.fn(async () => 'abc123')
    h.api.gitDiffNames = vi.fn(async () => [] as string[])
    h.api.usageActivity = vi.fn()
    h.api.claudeStreamIsAlive = vi.fn(async () => true)
    chat = useChatStore()
    agent = AGENT
    vi.spyOn(chat, 'agentConfigFor').mockImplementation(() => agent)
    chat.ensureConvState(CONV)
    Object.assign(chat.getChatSessionFor(CONV), {
      claudeSessionId: 'sess-1',
      agentId: 'claude',
      sessionIds: { claude: 'sess-1', claudeAgentId: 'claude' }
    })
    chat.recordPlacement(CONV, PLACE)
    next.place = PLACE
    chat.addMessageTo(CONV, { id: 'u1', role: 'user', content: 'do it', timestamp: '' })
    chat.setAutoContinueFor(CONV, true)
    initStdoutParser()
    undo = useAutoContinue()
  })
  afterEach(() => {
    undo()
    destroyStdoutParser()
    vi.useRealTimers()
  })

  it('continues a crashed turn after the wait, in the same session, as Kleron', async () => {
    await die()
    expect(autoContinueWait(CONV, marker()!.id)).toBeDefined()
    await wait(AUTO_CONTINUE_WAIT_MS - 100)
    expect(sends()).toEqual([])
    await wait(200)

    expect(sends()).toHaveLength(1)
    expect(sends()[0]).toContain('Your last turn was cut off because')
    const sent = chat.getMessagesFor(CONV).findLast((m) => m.role === 'user')
    expect(sent?.parts).toEqual([{ type: 'auto-continue', attempt: 1 }])
    expect(notices()).toEqual([expect.stringMatching(/was cut off, and Kleron continued it$/)])
    expect(decision()).toMatchObject({ outcome: 'continued', reason: 'error-reap', attempts: 1 })
  })

  it('does the same for another brand', async () => {
    agent = KIRO
    Object.assign(chat.getChatSessionFor(CONV), {
      agentId: 'kiro',
      sessionIds: { kiro: 'k-1', kiroAgentId: 'kiro' }
    })
    await die()
    await wait()
    expect(sends()).toHaveLength(1)
  })

  it('sends nothing with the switch off, and the setting decides for a chat without one', async () => {
    chat.setAutoContinueFor(CONV, false)
    await die()
    await wait()
    expect(sends()).toEqual([])
    expect(marker()).toBeDefined()
    expect(notices()).toEqual([expect.stringMatching(/hit an error$/)])
    expect(decision()).toMatchObject({ outcome: 'refused', why: 'off' })
    expect(chat.autoContinueFor('conv-with-no-switch')).toBe(false)
  })

  it.each(['none', 'oom-kill'] as const)('never after an error it cannot place (%s)', async (e) => {
    await die(e)
    await wait()
    expect(sends()).toEqual([])
    expect(notices()).toEqual([expect.stringMatching(/hit an error$/)])
    expect(marker()?.parts?.[0]).toMatchObject({ notContinued: 'unknown-error' })
  })

  it.each<[string, () => void]>([
    ['Stop', () => chat.stopCurrentTurn(CONV, { reason: 'user' })],
    ['a model switch', () => chat.endSession(CONV, 'model-switch')],
    ['a FAFO change', () => chat.endSession(CONV, 'fafo-change')],
    ['Clear', () => chat.clearChat(CONV)],
    ['Retry', () => chat.endSession(CONV, 'retry')]
  ])('never after %s', async (_name, act) => {
    startTurn()
    await wait(50)
    act()
    h.emitParserEvent(streamEvent('agent:complete', TERM))
    await wait(AUTO_CONTINUE_WAIT_MS + 100)
    expect(sends()).toEqual([])
  })

  it('never after a turn that ended by itself, nor when the chat went quiet', async () => {
    startTurn()
    h.emitParserEvent(streamEvent('turn:end', TERM))
    h.emitParserEvent(streamEvent('agent:error', TERM, { errorCode: 'process-died' }))
    await wait(AUTO_CONTINUE_WAIT_MS + 100)
    expect(sends()).toEqual([])
    expect(marker()).toBeUndefined()
  })

  it.each<[string, () => void, string]>([
    [
      'the folder is gone',
      () => (h.api.fsExists = vi.fn(async () => ({ exists: false }))),
      'folder-missing'
    ],
    ['it would run elsewhere', () => (next.place = { ...PLACE, cwd: '/other' }), 'folder-changed'],
    ['it needs a new worktree', () => (next.place = null), 'folder-changed'],
    [
      'the session cannot be resumed',
      () => Object.assign(chat.getChatSessionFor(CONV), { agentId: 'other', sessionIds: {} }),
      'no-session'
    ]
  ])('refuses when %s, and the marker says why', async (_name, change, why) => {
    await die()
    change()
    await wait()
    expect(sends()).toEqual([])
    expect(marker()?.parts?.[0]).toMatchObject({ notContinued: why })
    expect(notices()).toEqual([expect.stringMatching(/hit an error$/)])
    expect(decision()).toMatchObject({ outcome: 'refused', why })
  })

  it('picks up a turn whose worktree dropped out and came back', async () => {
    startTurn()
    await wait(50)
    next.place = null
    chat.endSession(CONV, 'worktree-lost')
    h.emitParserEvent(streamEvent('agent:complete', TERM))
    await wait(1000)
    next.place = PLACE
    await wait()
    expect(sends()).toHaveLength(1)
    expect(sends()[0]).toContain('worktree could not be found')
  })

  it('stops after the limit when the process dies every time', async () => {
    await die()
    for (let i = 0; i < AUTO_CONTINUE_LIMIT + 2; i++) {
      await wait(AUTO_CONTINUE_WAIT_MS + 100)
      if (sends().length === i + 1) await die()
    }
    expect(sends()).toHaveLength(AUTO_CONTINUE_LIMIT)
    expect(marker()?.parts?.[0]).toMatchObject({ notContinued: 'limit' })
  })

  it('does not take an empty notification turn for a finished one', async () => {
    await die()
    await wait(AUTO_CONTINUE_WAIT_MS + 100)
    h.emitParserEvent(streamEvent('turn:start', TERM, { sessionId: 'sess-1' }))
    h.emitParserEvent(streamEvent('turn:end', TERM, { answeredNothing: true }))
    await die()
    await wait(AUTO_CONTINUE_WAIT_MS + 100)
    expect(decision()).toMatchObject({ outcome: 'continued', attempts: 2 })
  })

  it.each<[string, () => void]>([
    ['Cancel', () => autoContinueWait(CONV, marker()!.id)!.cancel()],
    ['typing', () => chat.setDraftFor(CONV, 'wait')],
    ['the switch', () => switchAutoContinue(CONV, false)]
  ])('%s during the wait stops it', async (_name, act) => {
    await die()
    act()
    await wait(AUTO_CONTINUE_WAIT_MS + 100)
    expect(sends()).toEqual([])
    expect(decision()).toMatchObject({ why: 'cancelled' })
  })

  it('sends once with two panels on the chat, and nothing while one of them sends', async () => {
    const second = useAutoContinue()
    await die()
    await wait(AUTO_CONTINUE_WAIT_MS + 100)
    expect(sends()).toHaveLength(1)
    second()
  })

  it('never queues its message when the chat is claimed', async () => {
    await die()
    chat.beginQueueDispatch(CONV)
    await wait()
    expect(sends()).toEqual([])
    expect(chat.getQueueFor(CONV)).toEqual([])
  })

  describe('with a message of the user waiting', () => {
    const queued: QueuedChatMessage = {
      id: 'q1',
      text: 'also this',
      agentPrompt: 'also this',
      displayContent: 'also this',
      queuedAt: ''
    }

    it('lets it go once, with the notice, and adds nothing', async () => {
      useQueueDrain()
      startTurn()
      chat.enqueueMessage(CONV, queued)
      await die()
      await wait(AUTO_CONTINUE_WAIT_MS + 100)
      expect(sends()).toHaveLength(1)
      expect(sends()[0]).toMatch(/^Your last turn was cut off.*\n\nalso this$/s)
      const shown = chat.getMessagesFor(CONV).findLast((m) => m.role === 'user')
      expect(shown?.displayContent).toBe('also this')
    })

    it('respects a paused queue', async () => {
      useQueueDrain()
      chat.enqueueMessage(CONV, queued)
      chat.setQueuePaused(CONV, true)
      await die()
      await wait(AUTO_CONTINUE_WAIT_MS + 100)
      expect(sends()).toEqual([])
    })
  })

  it('keeps the switch with the chat', () => {
    expect(h.api.chatUpdateConversation).toHaveBeenCalledWith(CONV, {
      composerSelection: expect.objectContaining({ autoContinue: true })
    })
  })
})
