import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import {
  setupHarness,
  streamEvent,
  streamTerminal,
  type ApiMock
} from '@renderer/stores/__tests__/_harness'
import { destroyStdoutParser, initStdoutParser } from '@renderer/utils/stdoutParser'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useChatStore } from '@renderer/stores/chat'
import type { AgentConfig, ChatMessage } from '@renderer/types'
import type { StreamEventType } from '@shared/streamEvents'

const notify = vi.hoisted(() => vi.fn())
vi.mock('@renderer/utils/notifyError', () => ({ notifyError: notify }))
vi.mock('@renderer/components/chat/ConfirmRewindModal.vue', () => ({ default: {} }))
vi.mock('@renderer/composables/useKickoff', () => ({
  useKickoff: () => ({
    kickoff: vi.fn(),
    resolvePlacement: vi.fn(async () => ({ cwd: '/old', reason: 'fafo', at: 0 }))
  })
}))
vi.mock('@renderer/composables/useAgentConfig', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@renderer/composables/useAgentConfig')>()),
  usesStreamSession: () => true
}))

import { canSwitchAnswer } from '../useAnswerVersions'
import { useChatSend } from '../useChatSend'
import { useChatRewind, type RewindLoss } from '../useChatRewind'

const CLAUDE = {
  id: 'claude-opus',
  label: 'Opus',
  brand: 'claude',
  supportsResume: true
} as AgentConfig
const at = (sessionId: string, entryId: string): Partial<ChatMessage> => ({
  rewindPoint: { end: { sessionId, entryId } }
})
const msg = (
  id: string,
  role: ChatMessage['role'],
  extra: Partial<ChatMessage> = {}
): ChatMessage => ({
  id,
  role,
  content: `text ${id}`,
  timestamp: '',
  ...(role === 'agent' && { brand: 'claude' }),
  ...extra
})
let seq = 0

describe('useChatRewind', () => {
  let CONV: string
  let TERM: string
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>
  let alive: boolean
  let answer: boolean
  let asked: RewindLoss | undefined

  const mock = (name: string): Mock => h.api[name] as Mock
  const ids = (): string[] => chat.getMessagesFor(CONV).map((m) => m.id)
  const starts = (): Record<string, unknown>[] =>
    mock('claudeStreamStart').mock.calls.map((c) => c[0])
  const sent = (): string => mock('claudeStreamSendUser').mock.lastCall![1]
  const send = (text: string): Promise<void> =>
    useChatSend().sendMessage(CONV, {
      id: 'new',
      text,
      agentPrompt: text,
      displayContent: text,
      queuedAt: ''
    })
  /** What the agent does with the next message. */
  function onSend(...types: StreamEventType[]): void {
    h.api.claudeStreamSendUser = vi.fn(async () => {
      h.emitParserEvent(streamEvent('turn:start', TERM, { sessionId: 'sess-new' }))
      for (const type of types) h.emitParserEvent(streamEvent(type, TERM, { content: 'ok' }))
      return true
    })
  }

  beforeEach(() => {
    CONV = `conv-rewind-${++seq}`
    TERM = streamTerminal(CONV)
    notify.mockReset()
    answer = true
    asked = undefined
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    vi.stubGlobal('useOverlay', () => ({
      create: (_modal: unknown, opts: { props: { loss: RewindLoss } }) => ({
        open: async () => {
          asked = opts.props.loss
          return answer
        }
      })
    }))
    h = setupHarness()
    destroyStdoutParser()
    initStdoutParser()
    chat = useChatStore()
    vi.spyOn(chat, 'agentConfigFor').mockReturnValue(CLAUDE)
    alive = true
    h.api.claudeStreamIsAlive = vi.fn(async () => alive)
    h.api.claudeStreamEnd = vi.fn(async () => {
      if (!alive) return
      alive = false
      h.emitParserEvent(streamEvent('agent:complete', TERM))
    })
    h.api.claudeStreamStart = vi.fn(async () => {
      alive = true
    })
    h.api.chatDeleteMessages = vi.fn(async () => {})
    h.api.usageActivity = vi.fn()
    h.api.chatGetMessages = vi.fn(async () => [...chat.getMessagesFor(CONV)])
    h.api.gitHeadSha = vi.fn(async () => 'abc123')
    h.api.gitDiffNames = vi.fn(async () => [])
    onSend('agent:reasoning', 'turn:end')
    chat.currentConversationId = CONV
    chat.ensureConvState(CONV).placement = { cwd: '/old', reason: 'fafo', at: 0 }
    for (const m of [
      msg('u1', 'user'),
      msg('a1', 'agent', at('sess-old', 'e1')),
      msg('u2', 'user', { displayContent: 'shown u2' }),
      msg('a2', 'agent', at('sess-old', 'e2')),
      msg('d1', 'system', { parts: [{ type: 'compaction-divider', trigger: 'auto' }] }),
      msg('u3', 'user'),
      msg('a3', 'agent', at('sess-old', 'e3'))
    ])
      chat.addMessageTo(CONV, m)
    Object.assign(chat.getChatSessionFor(CONV), {
      agentId: CLAUDE.id,
      brand: 'claude',
      claudeSessionId: 'sess-old',
      sessionIds: {
        claude: 'sess-old',
        claudeAgentId: CLAUDE.id,
        claudeSyncedMsgId: 'a3',
        kiro: 'k-1',
        kiroAgentId: 'kiro',
        kiroSyncedMsgId: 'a1',
        openai: 'c-1',
        openaiSyncedMsgId: 'u3'
      }
    })
  })

  it('removes the message and all after it in one write, and hands its text back', async () => {
    chat.setDraftFor(CONV, 'half typed')
    await useChatRewind().rewindTo(CONV, 'u2')

    expect(asked).toEqual({ messages: 4, delegates: 0, queued: 0, attachments: 0, answers: 0 })
    expect(ids()).toEqual(['u1', 'a1'])
    expect(chat.draftFor(CONV)).toBe('shown u2\n\nhalf typed')
    // Kiro's session ends before the cut. Claude's and Codex's have seen what goes.
    expect(mock('chatDeleteMessages').mock.calls).toEqual([
      [
        CONV,
        ['u2', 'a2', 'd1', 'u3', 'a3'],
        { kiro: 'k-1', kiroAgentId: 'kiro', kiroSyncedMsgId: 'a1' }
      ]
    ])
    expect(mock('claudeStreamEnd')).toHaveBeenCalledWith(CONV, 'rewound')
    expect(chat.getMessagesFor(CONV).some((m) => m.parts?.[0]?.type === 'cut-off')).toBe(false)
  })

  it('does nothing when the question is answered with Cancel', async () => {
    answer = false
    await useChatRewind().rewindTo(CONV, 'u2')
    expect(ids()).toHaveLength(7)
    expect(alive).toBe(true)
  })

  it('refuses while a turn runs, or waits on background work', async () => {
    chat.startAgentMessage(TERM, 'Opus')
    await useChatRewind().rewindTo(CONV, 'u2')
    expect(asked).toBeUndefined()
    expect(notify.mock.calls[0][0].description).toContain('Stop it first')
    expect(mock('chatDeleteMessages')).not.toHaveBeenCalled()
  })

  it('leaves the chat as it was when the database refuses', async () => {
    h.api.chatDeleteMessages = vi.fn(async () => {
      throw new Error('disk full')
    })
    const before = { ...chat.getChatSessionFor(CONV).sessionIds }
    await useChatRewind().rewindTo(CONV, 'u2')
    expect(ids()).toHaveLength(7)
    expect(chat.getChatSessionFor(CONV).sessionIds).toEqual(before)
    expect(chat.draftFor(CONV)).toBe('')
    expect(notify.mock.lastCall![0].title).toBe("Couldn't rewind the chat")
  })

  it('counts what else is lost, and keeps queued messages back', async () => {
    vi.spyOn(useBackgroundTasksStore(), 'delegateCounts').mockReturnValue({
      done: 3,
      failed: 0,
      running: 1,
      queued: 1,
      lost: 0
    })
    chat.enqueueMessage(CONV, {
      id: 'q1',
      text: 'later',
      agentPrompt: 'later',
      displayContent: 'later',
      queuedAt: ''
    })
    await useChatRewind().rewindTo(CONV, 'u3')
    expect(asked).toEqual({ messages: 2, delegates: 2, queued: 1, attachments: 0, answers: 0 })
    expect(chat.isQueuePaused(CONV)).toBe(true)
    expect(chat.getQueueFor(CONV)).toHaveLength(1)
  })

  describe('with answers put away', () => {
    const retried = (id: string): void => {
      const { messages } = chat.ensureConvState(CONV)
      const i = messages.findIndex((m) => m.id === id)
      messages[i] = { ...messages[i], answers: { shown: 1, total: 3 } }
    }

    it('says how many go with the messages', async () => {
      retried('u2')
      await useChatRewind().rewindTo(CONV, 'u3')
      expect(asked?.answers).toBe(0)
      await useChatRewind().rewindTo(CONV, 'u2')
      expect(asked?.answers).toBe(2)
    })

    it('the question that is last again can change its answer again', async () => {
      retried('u2')
      expect(canSwitchAnswer(CONV, 1)).toBe(false)
      await useChatRewind().rewindTo(CONV, 'u3')
      expect(canSwitchAnswer(CONV, 1)).toBe(true)
    })
  })

  describe('the next message', () => {
    it("goes into Claude's session as it was, without the chat as text", async () => {
      await useChatRewind().rewindTo(CONV, 'u3')
      await send('try this')

      const cut = { sessionId: 'sess-old', entryId: 'e2' }
      expect(starts()).toHaveLength(1)
      expect(starts()[0]).toMatchObject({
        resumeSessionId: 'sess-old',
        forkSession: true,
        rewind: cut
      })
      expect(sent()).toBe('try this')
      expect(ids().slice(0, 5)).toEqual(['u1', 'a1', 'u2', 'a2', 'd1'])
      expect(chat.getChatSessionFor(CONV).sessionIds?.claude).toBe('sess-new')
      expect(chat.getMessagesFor(CONV).at(-1)?.rewindPoint?.from).toEqual(cut)
    })

    it('can go back to before a compaction', async () => {
      await useChatRewind().rewindTo(CONV, 'u2')
      await send('again')
      expect(starts()[0]).toMatchObject({ rewind: { sessionId: 'sess-old', entryId: 'e1' } })
      expect(chat.getMessagesFor(CONV).some((m) => m.id === 'd1')).toBe(false)
    })

    it('starts clean after a rewind to the first message', async () => {
      await useChatRewind().rewindTo(CONV, 'u1')
      await send('fresh')
      expect(starts()[0]!.resumeSessionId).toBeUndefined()
      expect(sent()).toBe('fresh')
    })

    it('gets the kept chat as text when that session does not answer', async () => {
      await useChatRewind().rewindTo(CONV, 'u3')
      h.api.claudeStreamSendUser = vi.fn(async () => {
        h.emitParserEvent(streamEvent('turn:start', TERM, { sessionId: 'sess-x' }))
        if (starts().length === 1)
          h.emitParserEvent(streamEvent('agent:error', TERM, { message: 'rejected' }))
        return true
      })
      await send('try this')

      expect(starts()).toHaveLength(2)
      expect(starts()[1]!.resumeSessionId).toBeUndefined()
      expect(sent()).toContain('text a2')
      expect(sent()).not.toContain('text a3')
      expect(chat.getMessagesFor(CONV).filter((m) => m.role === 'user')).toHaveLength(3)
      expect(chat.getMessagesFor(CONV).filter((m) => m.streaming)).toHaveLength(1)
    })
  })
})
