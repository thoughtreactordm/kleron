import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import {
  setupHarness,
  streamEvent,
  streamTerminal,
  type ApiMock
} from '@renderer/stores/__tests__/_harness'
import { useChatStore, type QueuedChatMessage } from '@renderer/stores/chat'
import type { AgentConfig } from '@renderer/types'
import type { ChatPlacement } from '@shared/chatPlacement'

// A conversation whose session is still alive in main, sent to after the
// composer moved to another model: the next turn has to run on the new one.

const resolvePlacementMock = vi.fn(async (opts: { fafo?: boolean }): Promise<ChatPlacement> =>
  opts.fafo
    ? { cwd: '/proj', reason: 'fafo', at: 0 }
    : { cwd: '/proj/.claude/worktrees/wt-1', reason: 'worktree-bound', at: 0 }
)
vi.mock('@renderer/composables/useKickoff', () => ({
  useKickoff: () => ({ kickoff: vi.fn(), resolvePlacement: resolvePlacementMock })
}))
vi.mock('@renderer/composables/useAgentConfig', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@renderer/composables/useAgentConfig')>()),
  usesStreamSession: () => true
}))

import { useChatSend } from '../useChatSend'

const CONV = 'conv-1'
const OPUS = {
  id: 'claude-opus',
  label: 'Opus',
  brand: 'claude',
  model: 'opus',
  cliCommand: 'claude',
  shell: 'bash'
} as AgentConfig
const SONNET = { ...OPUS, id: 'claude-sonnet', label: 'Sonnet', model: 'sonnet' } as AgentConfig
const GEMINI = {
  id: 'gemini-flash',
  label: 'Gemini',
  brand: 'antigravity',
  model: 'gemini-flash',
  cliCommand: 'antigravity',
  shell: 'bash'
} as AgentConfig

function queued(id: string, text: string): QueuedChatMessage {
  return { id, text, agentPrompt: text, displayContent: text, queuedAt: '2026-11-15T00:00:00Z' }
}

describe('useChatSend: sending after the composer model changed', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>
  let selected: AgentConfig

  /** A session alive in main on `agent`, which dies (and says so) when ended. */
  function liveSessionOn(agent: AgentConfig, fafo?: boolean): void {
    let alive = true
    h.api.claudeStreamIsAlive = vi.fn(async () => alive)
    h.api.claudeStreamGetAgent = vi.fn(async () =>
      alive
        ? { brand: agent.brand, model: agent.model, ...(fafo !== undefined ? { fafo } : {}) }
        : null
    )
    h.api.claudeStreamEnd = vi.fn(async () => {
      alive = false
      h.emitParserEvent(streamEvent('agent:complete', streamTerminal(CONV)))
    })
    h.api.claudeStreamStart = vi.fn(async () => {
      alive = true
    })
  }

  beforeEach(() => {
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    h = setupHarness()
    h.api.gitHeadSha = vi.fn(async () => 'abc123')
    h.api.gitDiffNames = vi.fn(async () => [] as string[])
    h.api.usageActivity = vi.fn()
    chat = useChatStore()
    vi.spyOn(chat, 'agentConfigFor').mockImplementation(() => selected)
    chat.currentConversationId = CONV
    chat.ensureConvState(CONV)
    h.api.chatGetMessages = vi.fn(async () => [...chat.getMessagesFor(CONV)])
  })

  it('reuses the live session when it already runs the selected model', async () => {
    selected = OPUS
    liveSessionOn(OPUS)

    await useChatSend().sendMessage(CONV, queued('u1', 'hello'))

    expect(h.api.claudeStreamEnd).not.toHaveBeenCalled()
    expect(h.api.claudeStreamStart).not.toHaveBeenCalled()
    expect(h.api.claudeStreamSendUser).toHaveBeenCalledWith(CONV, 'hello', undefined, 'u1')
  })

  it('hands a changed thinking choice to a live local session instead of restarting it', async () => {
    selected = {
      ...OPUS,
      id: 'ollama:m:1b',
      brand: 'ollama',
      model: 'm:1b',
      supportsEffort: true,
      validEfforts: ['none', 'medium']
    } as AgentConfig
    liveSessionOn(selected)
    h.api.claudeStreamSetEffort = vi.fn(async () => true)
    vi.spyOn(chat, 'effectiveEffortFor').mockReturnValue('none')

    await useChatSend().sendMessage(CONV, queued('u1', 'hello'))

    expect(h.api.claudeStreamEnd).not.toHaveBeenCalled()
    expect(h.api.claudeStreamSetEffort).toHaveBeenCalledWith(CONV, 'none')
  })

  // The store has no record of the live session here (as after a reload), so the composer's switch
  // ended nothing, and the turn would go to the session still running the old model.
  it('restarts on the new brand when the live session runs another one', async () => {
    selected = GEMINI
    liveSessionOn(OPUS)
    expect(chat.hasPersistentStream(CONV)).toBe(false)

    await useChatSend().sendMessage(CONV, queued('u1', 'which model are you?'))

    expect(h.api.claudeStreamEnd).toHaveBeenCalledWith(CONV, 'model-switch')
    expect(h.api.claudeStreamStart).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: CONV, brand: 'antigravity', model: 'gemini-flash' })
    )
    const order = (name: string): number => (h.api[name] as Mock).mock.invocationCallOrder[0]
    expect(order('claudeStreamEnd')).toBeLessThan(order('claudeStreamStart'))
    expect(order('claudeStreamStart')).toBeLessThan(order('claudeStreamSendUser'))
    expect(chat.hasPersistentStream(CONV)).toBe(true)
    expect(chat.isStreamingFor(CONV)).toBe(true)
  })

  it('restarts on a same-brand model change', async () => {
    selected = SONNET
    liveSessionOn(OPUS)

    await useChatSend().sendMessage(CONV, queued('u1', 'hello'))

    expect(h.api.claudeStreamEnd).toHaveBeenCalledWith(CONV, 'model-switch')
    expect(h.api.claudeStreamStart).toHaveBeenCalledWith(
      expect.objectContaining({ brand: 'claude', model: 'sonnet' })
    )
  })

  it('gives the new model the thread so far', async () => {
    chat.addMessageTo(CONV, {
      id: 'u0',
      role: 'user',
      content: 'earlier question',
      timestamp: '2026-11-14T00:00:00Z'
    })
    chat.addMessageTo(CONV, {
      id: 'a0',
      role: 'agent',
      content: 'earlier answer',
      timestamp: '2026-11-14T00:00:01Z'
    })
    selected = GEMINI
    liveSessionOn(OPUS)

    await useChatSend().sendMessage(CONV, queued('u1', 'next question'))

    const prompt = (h.api.claudeStreamSendUser as Mock).mock.calls[0]?.[1] as string
    expect(prompt).toContain('<conversation_handoff')
    expect(prompt).toContain('earlier answer')
  })

  it('sends on the live session when main cannot say what it runs', async () => {
    selected = GEMINI
    liveSessionOn(OPUS)
    h.api.claudeStreamGetAgent = vi.fn(async () => {
      throw new Error('ipc down')
    })

    await useChatSend().sendMessage(CONV, queued('u1', 'hello'))

    expect(h.api.claudeStreamEnd).not.toHaveBeenCalled()
    expect(h.api.claudeStreamSendUser).toHaveBeenCalledWith(CONV, 'hello', undefined, 'u1')
  })

  it('restarts on the live branch when FAFO is toggled on mid-conversation', async () => {
    selected = { ...OPUS, supportsResume: true }
    chat.addMessageTo(CONV, {
      id: 'u0',
      role: 'user',
      content: 'worktree question',
      timestamp: '2026-11-14T00:00:00Z'
    })
    chat.addMessageTo(CONV, {
      id: 'a0',
      role: 'agent',
      content: 'worktree answer',
      timestamp: '2026-11-14T00:00:01Z'
    })
    chat.setClaudeSessionId('old-wt-session')
    liveSessionOn(selected, false)
    chat.setFafoFor(CONV, true)

    await useChatSend().sendMessage(CONV, queued('u1', 'work on the live branch now'))

    expect(h.api.claudeStreamEnd).toHaveBeenCalledWith(CONV, 'fafo-change')
    expect(h.api.claudeStreamStart).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: CONV,
        cwd: '/proj',
        fafo: true,
        resumeSessionId: undefined
      })
    )
    const prompt = (h.api.claudeStreamSendUser as Mock).mock.calls[0]?.[1] as string
    expect(prompt).toContain('<conversation_handoff')
    expect(prompt).toContain('worktree answer')
  })

  it('restarts in a worktree when FAFO is toggled off mid-conversation', async () => {
    selected = OPUS
    liveSessionOn(OPUS, true)
    chat.setFafoFor(CONV, false)

    await useChatSend().sendMessage(CONV, queued('u1', 'isolate this next edit'))

    expect(h.api.claudeStreamEnd).toHaveBeenCalledWith(CONV, 'fafo-change')
    expect(h.api.claudeStreamStart).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: CONV,
        cwd: '/proj/.claude/worktrees/wt-1',
        fafo: false
      })
    )
  })

  describe('with no live session, as after a restart', () => {
    const CHECKOUT: ChatPlacement = { cwd: '/proj', reason: 'fafo', at: 0 }
    const OLD_WORKTREE: ChatPlacement = {
      cwd: '/proj/.claude/worktrees/wt-old',
      reason: 'worktree-bound',
      at: 0
    }

    async function sendAfterRestart(
      agent: AgentConfig,
      last: ChatPlacement | null,
      fafo: boolean
    ): Promise<{ start: Record<string, unknown>; prompt: string }> {
      selected = { ...agent, supportsResume: true }
      chat.addMessageTo(CONV, {
        id: 'u0',
        role: 'user',
        content: 'earlier question',
        timestamp: '2026-12-21T00:00:00Z'
      })
      const session = chat.getChatSessionFor(CONV)
      session.claudeSessionId = 'old-session'
      session.agentId = agent.id
      if (last) chat.recordPlacement(CONV, last)
      liveSessionOn(selected)
      const starts = h.api.claudeStreamStart as Mock
      const alive = h.api.claudeStreamIsAlive as Mock
      alive.mockImplementation(async () => starts.mock.calls.length > 0)
      h.api.claudeStreamGetAgent = vi.fn(async () => null)
      chat.setFafoFor(CONV, fafo)

      await useChatSend().sendMessage(CONV, queued('u1', 'go on'))
      return {
        start: starts.mock.calls[0][0],
        prompt: (h.api.claudeStreamSendUser as Mock).mock.calls[0][1]
      }
    }

    it('starts fresh, with the thread, when FAFO was switched', async () => {
      const { start, prompt } = await sendAfterRestart(OPUS, CHECKOUT, false)
      expect(start).toMatchObject({ resumeSessionId: undefined, movedFrom: '/proj' })
      expect(prompt).toContain('<conversation_handoff')
      expect(prompt).toContain('working folder changed from /proj to')
    })

    it('resumes and tells the agent once when the folder changed by itself', async () => {
      const { start, prompt } = await sendAfterRestart(OPUS, OLD_WORKTREE, false)
      expect(start).toMatchObject({
        resumeSessionId: 'old-session',
        movedFrom: OLD_WORKTREE.cwd
      })
      expect(prompt).toContain('working folder changed')
      expect(prompt).not.toContain('<conversation_handoff')

      await useChatSend().sendMessage(CONV, queued('u2', 'and then'))
      const second = (h.api.claudeStreamSendUser as Mock).mock.calls[1][1] as string
      expect(second).not.toContain('working folder changed')
    })

    it('starts fresh in a new folder on a brand not known to resume there', async () => {
      const codex = { ...OPUS, id: 'codex', brand: 'openai', model: 'gpt' } as AgentConfig
      const { start } = await sendAfterRestart(codex, OLD_WORKTREE, false)
      expect(start).toMatchObject({ resumeSessionId: undefined })
    })

    it('resumes as before when the folder is the same, or there is no record', async () => {
      const same = await sendAfterRestart(OPUS, CHECKOUT, true)
      expect(same.start).toMatchObject({ resumeSessionId: 'old-session', movedFrom: undefined })
      expect(same.prompt).toBe('go on')
    })

    it('resumes a chat from before the record existed', async () => {
      const { start, prompt } = await sendAfterRestart(OPUS, null, false)
      expect(start).toMatchObject({ resumeSessionId: 'old-session', movedFrom: undefined })
      expect(prompt).toBe('go on')
    })
  })

  it('reuses the live session when FAFO mode is unchanged', async () => {
    selected = OPUS
    liveSessionOn(OPUS, true)
    chat.setFafoFor(CONV, true)

    await useChatSend().sendMessage(CONV, queued('u1', 'keep going'))

    expect(h.api.claudeStreamEnd).not.toHaveBeenCalled()
    expect(h.api.claudeStreamStart).not.toHaveBeenCalled()
  })
})
