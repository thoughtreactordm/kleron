import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import {
  setupHarness,
  streamEvent,
  streamTerminal,
  type ApiMock
} from '@renderer/stores/__tests__/_harness'
import { useChatStore, type QueuedChatMessage } from '@renderer/stores/chat'
import type { AgentConfig, ChatMessage } from '@renderer/types'

// Reattaching a conversation to a session that is no longer alive (app
// restart, idle timeout): what the first send waits for, what it carries, and
// what a Stop during that setup does.

vi.mock('@renderer/composables/useKickoff', () => ({
  useKickoff: () => ({
    kickoff: vi.fn(),
    resolvePlacement: vi.fn(async () => ({ cwd: '/proj', reason: 'fafo', at: 0 }))
  })
}))
vi.mock('@renderer/composables/useAgentConfig', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@renderer/composables/useAgentConfig')>()),
  usesStreamSession: () => true
}))

import { useChatSend } from '../useChatSend'

const CONV = 'conv-1'
const GEMINI = {
  id: 'gemini-flash',
  label: 'Gemini',
  brand: 'antigravity',
  cliCommand: 'antigravity',
  shell: 'bash',
  supportsResume: true
} as AgentConfig

const MUSE = {
  id: 'muse-1',
  label: 'Muse',
  brand: 'muse',
  cliCommand: 'muse',
  shell: 'bash',
  supportsResume: true
} as AgentConfig

function queued(id: string, text: string): QueuedChatMessage {
  return { id, text, agentPrompt: text, displayContent: text, queuedAt: '2026-11-11T00:00:00Z' }
}

function prior(id: string, role: 'user' | 'agent', content: string): ChatMessage {
  return { id, role, content, timestamp: '2026-11-10T00:00:00Z' }
}

/** Make the session start hang until the returned function is called. */
function holdSessionStart(h: ApiMock): () => void {
  let release: () => void = () => undefined
  h.api.claudeStreamStart = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        release = resolve
      })
  )
  return () => release()
}

function sentPrompt(h: ApiMock): string {
  return (h.api.claudeStreamSendUser as Mock).mock.calls[0]?.[1] as string
}

describe('useChatSend: first send into a session that has to be restarted', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    h = setupHarness()
    h.api.gitHeadSha = vi.fn(async () => 'abc123')
    h.api.gitDiffNames = vi.fn(async () => [] as string[])
    h.api.usageActivity = vi.fn()
    chat = useChatStore()
    vi.spyOn(chat, 'agentConfigFor').mockReturnValue(GEMINI)
    chat.currentConversationId = CONV
    chat.ensureConvState(CONV)
    chat.addMessageTo(CONV, prior('u0', 'user', 'earlier question'))
    chat.addMessageTo(CONV, prior('a0', 'agent', 'earlier answer'))
    h.api.chatGetMessages = vi.fn(async () => [...chat.getMessagesFor(CONV)])
    const session = chat.getChatSessionFor(CONV)
    session.sessionIds = { antigravity: 'cascade-1', antigravityAgentId: GEMINI.id }
  })

  // The wait was for an event Antigravity only emits once a message is sent,
  // so it ran out its 30 s every time and then replayed the whole thread.
  it('sends straight away and leaves the history to the resumed session', async () => {
    await useChatSend().sendMessage(CONV, queued('u1', 'next question'))

    expect(h.api.claudeStreamStart).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: CONV, resumeSessionId: 'cascade-1' })
    )
    expect(h.api.claudeStreamSendUser).toHaveBeenCalledWith(CONV, 'next question', undefined, 'u1')
  })

  it('replays the history when the session reports its resume lost', async () => {
    h.api.claudeStreamLostResume = vi.fn(async () => true)

    await useChatSend().sendMessage(CONV, queued('u1', 'next question'))

    const prompt = sentPrompt(h)
    expect(prompt).toContain('<conversation_handoff')
    expect(prompt).toContain('earlier answer')
    expect(prompt.endsWith('next question')).toBe(true)
  })

  it('does not send a turn that was stopped while its session was starting', async () => {
    const releaseStart = holdSessionStart(h)
    const { sendMessage } = useChatSend()

    const sending = sendMessage(CONV, queued('u1', 'stopped question'))
    await vi.waitFor(() => expect(h.api.claudeStreamStart).toHaveBeenCalled())
    chat.stopCurrentTurn(CONV)
    releaseStart()
    await sending

    expect(h.api.claudeStreamSendUser).not.toHaveBeenCalled()
    expect(chat.isStreamingFor(CONV)).toBe(false)

    // The conversation is free again: the resend goes out at once.
    h.api.claudeStreamStart = vi.fn(async () => {})
    await sendMessage(CONV, queued('u2', 'resent question'))
    expect(h.api.claudeStreamSendUser).toHaveBeenCalledTimes(1)
    expect(h.api.claudeStreamSendUser).toHaveBeenCalledWith(
      CONV,
      'resent question',
      undefined,
      'u2'
    )
  })

  // Only a Stop drops the turn. A bubble closed by anything else during setup (a late event from
  // the session that died) must not drop it silently.
  it('still sends when the bubble closed during setup without a Stop', async () => {
    const releaseStart = holdSessionStart(h)

    const sending = useChatSend().sendMessage(CONV, queued('u1', 'next question'))
    await vi.waitFor(() => expect(h.api.claudeStreamStart).toHaveBeenCalled())
    chat.completeAgentMessage(`stream:${CONV}`, false)
    releaseStart()
    await sending

    expect(h.api.claudeStreamSendUser).toHaveBeenCalledWith(CONV, 'next question', undefined, 'u1')
  })

  it('keeps the history owed when the send that carried it is rejected', async () => {
    h.api.claudeStreamLostResume = vi.fn(async () => true)
    h.api.claudeStreamSendUser = vi.fn(async () => false)
    const { sendMessage } = useChatSend()
    await sendMessage(CONV, queued('u1', 'rejected question'))

    // The session start() made is alive, so the retry does not re-examine it.
    h.api.claudeStreamIsAlive = vi.fn(async () => true)
    h.api.claudeStreamSendUser = vi.fn(async () => true)
    await sendMessage(CONV, queued('u2', 'retried question'))

    expect(sentPrompt(h)).toContain('<conversation_handoff')
  })

  it('never replays a stop marker, or a placeholder for the cancelled reply, to the agent', async () => {
    h.api.claudeStreamLostResume = vi.fn(async () => true)
    // A cancelled turn: the prompt stays, the empty bubble goes, a marker is left.
    chat.addMessageTo(CONV, prior('u9', 'user', 'abandoned question'))
    chat.setLastSubmittedPromptFor(chat.currentConversationId, 'abandoned question')
    chat.startAgentMessage(`stream:${CONV}`, 'Gemini')
    chat.stopCurrentTurn(CONV, { reason: 'user' })
    expect(chat.getMessagesFor(CONV).map((m) => m.role)).toEqual([
      'user',
      'agent',
      'user',
      'system'
    ])

    await useChatSend().sendMessage(CONV, queued('u1', 'next question'))

    const prompt = sentPrompt(h)
    expect(prompt).toContain('abandoned question')
    expect(prompt).not.toContain('stop-marker')
    expect(prompt).not.toContain('Cancelled')
    expect(prompt).not.toContain('output lost by client')
  })

  it('still gives a fresh session its history after the turn carrying it was stopped', async () => {
    h.api.claudeStreamLostResume = vi.fn(async () => true)
    const releaseStart = holdSessionStart(h)
    const { sendMessage } = useChatSend()

    const sending = sendMessage(CONV, queued('u1', 'stopped question'))
    await vi.waitFor(() => expect(h.api.claudeStreamStart).toHaveBeenCalled())
    chat.stopCurrentTurn(CONV)
    releaseStart()
    await sending

    // The session that start() made is alive now, so nothing would recompute it.
    h.api.claudeStreamIsAlive = vi.fn(async () => true)
    await sendMessage(CONV, queued('u2', 'resent question'))

    const prompt = sentPrompt(h)
    expect(prompt).toContain('<conversation_handoff')
    expect(prompt).toContain('earlier answer')
  })

  it('does not inject history when Muse resumes and session ID is the same', async () => {
    vi.spyOn(chat, 'agentConfigFor').mockReturnValue(MUSE)
    chat.getChatSessionFor(CONV).sessionIds = { muse: 'muse-sess-1', museAgentId: MUSE.id }
    h.api.claudeStreamStart = vi.fn(async () => {
      h.emitParserEvent(
        streamEvent('agent:started', streamTerminal(CONV), { sessionId: 'muse-sess-1' })
      )
    })

    await useChatSend().sendMessage(CONV, queued('u1', 'next question'))

    const prompt = sentPrompt(h)
    expect(prompt).not.toContain('<conversation_handoff')
    expect(prompt.endsWith('next question')).toBe(true)
  })

  it('injects history when Muse session/load fails and new session ID is reported', async () => {
    vi.spyOn(chat, 'agentConfigFor').mockReturnValue(MUSE)
    chat.getChatSessionFor(CONV).sessionIds = { muse: 'muse-sess-1', museAgentId: MUSE.id }
    h.api.claudeStreamStart = vi.fn(async () => {
      // Simulate Muse session/load failing over to a fresh session ID (claudeStreamLostResume stays false)
      h.emitParserEvent(
        streamEvent('agent:started', streamTerminal(CONV), { sessionId: 'muse-sess-2' })
      )
    })

    await useChatSend().sendMessage(CONV, queued('u1', 'next question'))

    const prompt = sentPrompt(h)
    expect(prompt).toContain('<conversation_handoff')
    expect(prompt).toContain('earlier answer')
    expect(prompt.endsWith('next question')).toBe(true)
  })

  it('preserves a live desktop session when preserveLiveSession is set (Kleron Remote)', async () => {
    h.api.claudeStreamIsAlive = vi.fn(async () => true)
    h.api.claudeStreamGetAgent = vi.fn(async () => ({
      brand: 'openai' as const,
      model: 'gpt-5.4',
      fafo: true
    }))

    await useChatSend().sendMessage(CONV, queued('u1', 'from phone'), {
      preserveLiveSession: true
    })

    expect(h.api.claudeStreamEnd).not.toHaveBeenCalled()
    expect(h.api.claudeStreamStart).not.toHaveBeenCalled()
    expect(h.api.claudeStreamSendUser).toHaveBeenCalledWith(CONV, 'from phone', undefined, 'u1')
  })
})

/**
 * The case Kleron Remote's spec calls out (spec-kleron-remote, R0-6): a reply
 * from a phone to a thread the desktop evicted.
 *
 * Nothing about this is remote-specific in the renderer — that is the point of
 * the shim — so it belongs here rather than in `src/remote/`. What makes it
 * worth pinning is that the phone decides everything from rows it has only just
 * read: the session to resume comes out of the conversation's own
 * `sessionIds`, and whether to replay the thread follows from whether that
 * resume landed. `smoke:remote` drives the same path through a real browser
 * against a stub desktop; this is the half that runs in CI.
 */
describe('useChatSend: a cold Claude thread, resumed from its stored session', () => {
  const CLAUDE = {
    id: 'claude-sonnet',
    label: 'Sonnet',
    brand: 'claude',
    cliCommand: 'claude',
    shell: 'bash',
    supportsResume: true
  } as AgentConfig

  // The thread as the desktop's database holds it. Nothing is seeded into the
  // store: the conversation starts genuinely absent, and every test below
  // hydrates it the way `RemoteThread` does on mount, so the rows the send
  // decides from are rows that came back from a read.
  const DESK_MESSAGES = [
    {
      id: 'm1',
      conversationId: CONV,
      role: 'user',
      content: 'What does the gateway do?',
      timestamp: '2026-11-10T00:00:00Z',
      sortOrder: 0,
      parts: []
    },
    {
      id: 'm2',
      conversationId: CONV,
      // `ChatMessageRole` is user | agent | system — the database has no
      // 'assistant', so a fixture using it is replayed as neither side's turn.
      role: 'agent',
      content: 'It serves /rpc and /events.',
      timestamp: '2026-11-10T00:01:00Z',
      sortOrder: 1,
      parts: []
    }
  ]

  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>
  /** The desktop's rows, which a send appends to as the real handler does. */
  let stored: Record<string, unknown>[]

  beforeEach(() => {
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    h = setupHarness()
    h.api.gitHeadSha = vi.fn(async () => 'abc123')
    h.api.gitDiffNames = vi.fn(async () => [] as string[])
    h.api.usageActivity = vi.fn()
    stored = DESK_MESSAGES.map((m) => ({ ...m }))
    // A paged read for the hydrate, the legacy array for the context injection,
    // exactly as the real handler answers them.
    h.api.chatGetMessages = vi.fn(async (_id: string, options?: unknown) =>
      options ? { messages: [...stored], hasMore: false } : [...stored]
    ) as ApiMock['api']['chatGetMessages']
    // Stored, not just acknowledged. The injection re-reads the thread from the
    // database and `historyBeforeCurrentTurn` cuts at the last user row, so a
    // fixture that forgets this turn replays nothing — which is how a bare
    // prompt passed for a replay in the first place.
    h.api.chatAddMessage = vi.fn(async (conversationId: string, input: ChatMessage) => {
      const row = { ...input, conversationId, sortOrder: stored.length }
      stored.push(row)
      return row
    }) as ApiMock['api']['chatAddMessage']
    h.api.chatGetConversation = vi.fn(async () => ({
      id: CONV,
      title: 'Hello from the desktop',
      cwd: null,
      sessionIds: { claude: 'sess-desk-1', claudeAgentId: CLAUDE.id }
    })) as ApiMock['api']['chatGetConversation']
    chat = useChatStore()
    vi.spyOn(chat, 'agentConfigFor').mockReturnValue(CLAUDE)
    chat.currentConversationId = CONV
  })

  /** What the thread view does on mount, before the composer can be used. */
  async function openThread(): Promise<void> {
    await chat.hydrateConversation(CONV)
  }

  it('reads the thread and its session out of the desktop on open', async () => {
    // The "hydrate it first" half: the conversation is not in memory at all, so
    // the transcript and the session to resume both have to come from the
    // desktop before anything can be sent.
    expect(chat.getMessagesFor(CONV)).toHaveLength(0)

    await openThread()

    expect(h.api.chatGetMessages).toHaveBeenCalledWith(CONV, expect.objectContaining({ limit: 50 }))
    expect(chat.getMessagesFor(CONV).map((m) => m.content)).toEqual([
      'What does the gateway do?',
      'It serves /rpc and /events.'
    ])
    expect(chat.getChatSessionFor(CONV).sessionIds).toMatchObject({ claude: 'sess-desk-1' })
  })

  it('asks to resume the session the desktop kept', async () => {
    await openThread()
    // Nothing is running when the phone opens the thread; the session the
    // start resumes answers alive, so the resume landed.
    let started = false
    h.api.claudeStreamIsAlive = vi.fn(async () => started)
    h.api.claudeStreamStart = vi.fn(async () => {
      started = true
      return 'term-1'
    })

    await useChatSend().sendMessage(CONV, queued('u1', 'Carry on from the phone'))

    expect(h.api.claudeStreamStart).toHaveBeenCalledTimes(1)
    expect(h.api.claudeStreamStart).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: CONV, resumeSessionId: 'sess-desk-1' })
    )
    // Resumed, so the session already holds the thread: sending it again would
    // duplicate the history rather than restore it.
    expect(sentPrompt(h)).toBe('Carry on from the phone')
  })

  it('starts fresh and replays the thread when that resume does not land', async () => {
    // `isAlive` false after the start is a resume that missed — the session the
    // desk left behind is gone. Without the replay the agent gets a bare
    // prompt and the thread is silently lost, which is the failure this whole
    // row exists for.
    await openThread()
    h.api.claudeStreamIsAlive = vi.fn(async () => false)

    await useChatSend().sendMessage(CONV, queued('u1', 'Carry on from the phone'))

    const starts = (h.api.claudeStreamStart as Mock).mock.calls.map((c) => c[0])
    expect(starts).toHaveLength(2)
    expect(starts[0]).toMatchObject({ resumeSessionId: 'sess-desk-1' })
    expect(starts[1].resumeSessionId).toBeUndefined()

    const prompt = sentPrompt(h)
    // 0.30.1 replays the thread in a handoff envelope; what matters here is that
    // the turns are in the prompt at all, whatever carries them.
    expect(prompt).toContain('<conversation_handoff')
    expect(prompt).toContain('What does the gateway do?')
    expect(prompt).toContain('It serves /rpc and /events.')
    expect(prompt.endsWith('Carry on from the phone')).toBe(true)
  })
})
