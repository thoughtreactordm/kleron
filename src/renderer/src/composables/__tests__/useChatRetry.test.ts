import { computed, nextTick } from 'vue'
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import {
  flushFrame,
  setupHarness,
  streamEvent,
  streamTerminal,
  type ApiMock
} from '@renderer/stores/__tests__/_harness'
import { destroyStdoutParser, initStdoutParser } from '@renderer/utils/stdoutParser'
import { useChatStore, type QueuedChatMessage } from '@renderer/stores/chat'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useSettingsStore } from '@renderer/stores/settings'
import type { BackgroundTask } from '@shared/streamEvents'
import type { KeptAnswer } from '@shared/chatDb'
import type { AgentConfig, ChatMessage, ChatMessagePart } from '@renderer/types'

const notifyMock = vi.hoisted(() => vi.fn())
const kick = vi.hoisted(() => ({
  kickoff: vi.fn(),
  resolvePlacement: vi.fn(),
  isStream: true
}))

vi.mock('@renderer/utils/notifyError', () => ({ notifyError: notifyMock }))
vi.mock('@renderer/composables/useKickoff', () => ({ useKickoff: () => kick }))
vi.mock('@renderer/composables/useAgentConfig', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@renderer/composables/useAgentConfig')>()),
  usesStreamSession: () => kick.isStream
}))

import { canSwitchAnswer, switchAnswer } from '../useAnswerVersions'
import {
  retryQuestionFor,
  retryWarning,
  useChatRetry,
  type ChatRetryOptions
} from '../useChatRetry'
import { useChatSend, useQueueDrain } from '../useChatSend'

const CLAUDE = {
  id: 'claude-opus',
  label: 'Opus',
  brand: 'claude',
  model: 'claude-opus',
  cliCommand: 'claude',
  shell: 'bash',
  supportsResume: true
} as AgentConfig
const MUSE = { ...CLAUDE, id: 'muse-1', label: 'Muse', brand: 'muse', model: 'm' } as AgentConfig
const OLLAMA = {
  ...CLAUDE,
  id: 'ollama:qwen3',
  label: 'qwen3',
  brand: 'ollama',
  model: 'qwen3',
  supportsResume: false
} as AgentConfig

const OLD_SESSION = {
  claude: 'sess-old',
  claudeAgentId: CLAUDE.id,
  claudeSyncedMsgId: 'a3'
}
const IMAGE = 'data:image/png;base64,iVBORw0KGgo='

function user(id: string, content: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  return { id, role: 'user', content, timestamp: '2026-12-23T10:00:00Z', ...extra }
}
function reply(id: string, content: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id,
    role: 'agent',
    content,
    timestamp: '2026-12-23T10:01:00Z',
    agentLabel: 'Opus',
    brand: 'claude',
    model: 'claude-opus',
    ...extra
  }
}

let seq = 0

describe('useChatRetry', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>
  let CONV: string
  let TERM: string
  let agent: AgentConfig
  /** The conversation's rows and session ids, as the database would hold them. */
  let rows: ChatMessage[]
  let savedIds: Record<string, string> | undefined
  let alive: boolean
  let putAway: (KeptAnswer & { rows: ChatMessage[] })[]

  const ids = (conv = CONV): string[] => chat.getMessagesFor(conv).map((m) => m.id)
  const mock = (name: string): Mock => h.api[name] as Mock
  const retry = (conv = CONV, opts?: { confirmed: boolean }): Promise<void> =>
    useChatRetry({
      convId: computed(() => conv),
      composerAgent: computed(() => agent)
    } as ChatRetryOptions).retryLastMessage(opts)

  function load(messages: ChatMessage[], conv = CONV): void {
    chat.ensureConvState(conv)
    for (const m of messages) chat.addMessageTo(conv, m)
    if (conv === CONV) rows = messages.map((m) => ({ ...m }))
  }

  /** The chat is as it was before Retry, on screen and in the database. */
  function expectUntouched(before: string[]): void {
    expect(ids()).toEqual(before)
    expect(rows.map((m) => m.id)).toEqual(before)
    expect(savedIds).toBeUndefined()
    const session = chat.getChatSessionFor(CONV)
    expect(session.sessionIds).toEqual(OLD_SESSION)
    expect(session.claudeSessionId).toBe('sess-old')
    expect(session.agentId).toBe(CLAUDE.id)
    expect(chat.placementFor(CONV)).toMatchObject({ cwd: '/old' })
    expect(chat.isStreamingFor(CONV)).toBe(false)
    const ended = mock('claudeStreamEnd').mock.calls.map((c) => c[1])
    expect(ended).not.toContain('retry')
    expect(mock('claudeStreamSettleDelegates')).not.toHaveBeenCalled()
  }

  beforeEach(() => {
    CONV = `conv-retry-${++seq}`
    TERM = streamTerminal(CONV)
    notifyMock.mockReset()
    kick.isStream = true
    kick.kickoff.mockReset()
    kick.resolvePlacement
      .mockReset()
      .mockImplementation(async () => ({ cwd: '/old', reason: 'fafo', at: 0 }))
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    h = setupHarness()
    destroyStdoutParser()
    initStdoutParser()
    chat = useChatStore()
    agent = CLAUDE
    vi.spyOn(chat, 'agentConfigFor').mockImplementation(() => agent)
    alive = true
    savedIds = undefined
    chat.currentConversationId = CONV
    h.api.claudeStreamIsAlive = vi.fn(async () => alive)
    h.api.claudeStreamEnd = vi.fn(async () => {
      if (!alive) return
      alive = false
      h.emitParserEvent(streamEvent('agent:complete', TERM))
    })
    h.api.claudeStreamStart = vi.fn(async () => {
      alive = true
    })
    h.api.claudeStreamSettleDelegates = vi.fn(async () => {})
    h.api.chatGetMessages = vi.fn(async () => rows)
    h.api.chatAddMessage = vi.fn(async (_id: string, m: ChatMessage) => {
      rows = [...rows.filter((r) => r.id !== m.id), m]
    })
    putAway = []
    h.api.chatDeleteMessages = vi.fn(
      async (
        _id: string,
        gone: string[],
        sessionIds?: Record<string, string>,
        keep?: KeptAnswer
      ) => {
        if (keep) putAway.push({ ...keep, rows: rows.filter((r) => gone.includes(r.id)) })
        rows = rows.filter((r) => !gone.includes(r.id))
        savedIds = sessionIds
      }
    )
    h.api.chatShowAnswer = vi.fn(
      async (input: { version: number; messageIds: string[]; keep?: KeptAnswer }) => {
        const [next] = putAway.splice(0)
        const gone = rows.filter((r) => input.messageIds.includes(r.id))
        if (input.keep) putAway.push({ ...input.keep, rows: gone })
        rows = [...rows.filter((r) => !gone.includes(r)), ...next.rows]
        savedIds = next.sessionIds
        const after = next.rows.map((r) => ({ ...r, agentBrand: r.brand, parts: r.parts ?? [] }))
        return {
          before: [],
          after,
          sessionIds: next.sessionIds,
          placement: next.placement,
          answers: input.keep && {
            shown: input.version,
            total: 2,
            otherFiles: input.keep.changedFiles
          }
        }
      }
    )
    h.api.chatUpdateConversation = vi.fn(
      async (_id: string, input: { sessionIds?: Record<string, string> }) => {
        if (input.sessionIds) savedIds = input.sessionIds
      }
    )
    load([
      user('u1', 'first question'),
      reply('a1', 'first answer'),
      user('u2', 'second question'),
      reply('a2', 'second answer'),
      user('u3', 'third question', { displayContent: 'shown question' }),
      reply('a3', 'third answer')
    ])
    chat.ensureConvState(CONV).placement = { cwd: '/old', reason: 'fafo', at: 0 }
    Object.assign(chat.getChatSessionFor(CONV), {
      agentId: CLAUDE.id,
      brand: 'claude',
      claudeSessionId: 'sess-old',
      sessionIds: { ...OLD_SESSION }
    })
  })

  it('sends one message: the question, with the earlier answers as its history', async () => {
    await retry()

    expect(mock('claudeStreamSendUser')).toHaveBeenCalledTimes(1)
    const [conv, text] = mock('claudeStreamSendUser').mock.calls[0]
    expect(conv).toBe(CONV)
    expect(text).toContain('first answer')
    expect(text).toContain('second answer')
    expect(text).not.toContain('third answer')
    expect(text.endsWith('third question')).toBe(true)
    expect(mock('claudeStreamStart')).toHaveBeenCalledTimes(1)
    expect(mock('claudeStreamStart').mock.calls[0][0].resumeSessionId).toBeUndefined()
  })

  it('takes the old answer out once the agent has the question, and keeps the question', async () => {
    await retry()

    expect(ids().slice(0, -1)).toEqual(['u1', 'a1', 'u2', 'a2', 'u3'])
    expect(chat.getMessagesFor(CONV).at(-1)).toMatchObject({ role: 'agent', streaming: true })
    expect(chat.getMessagesFor(CONV).at(-2)?.displayContent).toBe('shown question')
    expect(rows.map((m) => m.id)).toEqual(['u1', 'a1', 'u2', 'a2', 'u3'])
    // The old session holds the old answer: a crash now must not bring it back.
    expect(savedIds).toEqual({})
    expect(mock('claudeStreamSettleDelegates')).toHaveBeenCalledWith(CONV, 'retry')
    expect(notifyMock).not.toHaveBeenCalled()

    h.emitParserEvent(streamEvent('turn:start', TERM, { sessionId: 'sess-new' }))
    expect(savedIds).toEqual({ claude: 'sess-new', claudeAgentId: CLAUDE.id })
  })

  it('keeps the old turn and session while the agent is still starting', async () => {
    agent = MUSE
    let release = (): void => {}
    h.api.claudeStreamStart = vi.fn(async () => {
      alive = true
      // Muse names its session here, before it has the message.
      h.emitParserEvent(streamEvent('agent:started', TERM, { sessionId: 'muse-new' }))
      await new Promise<void>((r) => (release = r))
    })
    const done = retry()
    await vi.waitFor(() => expect(mock('claudeStreamStart')).toHaveBeenCalled())

    expect(ids().slice(0, -1)).toEqual(['u1', 'a1', 'u2', 'a2', 'u3', 'a3'])
    expect(savedIds).toBeUndefined()

    release()
    await done
    expect(savedIds).toEqual({ muse: 'muse-new', museAgentId: MUSE.id })
  })

  it('handles what the agent sent before the chat had caught up with it', async () => {
    h.api.claudeStreamSendUser = vi.fn(async () => {
      h.emitParserEvent(streamEvent('turn:start', TERM, { sessionId: 'sess-new' }))
      h.emitParserEvent(streamEvent('agent:reasoning', TERM, { content: 'new answer' }))
      h.emitParserEvent(streamEvent('turn:end', TERM))
      return true
    })
    await retry()

    expect(savedIds).toEqual(expect.objectContaining({ claude: 'sess-new' }))
    expect(chat.getMessagesFor(CONV).at(-1)?.content).toBe('new answer')
    expect(chat.isStreamingFor(CONV)).toBe(false)
  })

  describe('a step fails', () => {
    const before = ['u1', 'a1', 'u2', 'a2', 'u3', 'a3']
    const steps: [string, () => void][] = [
      [
        'placement',
        () => {
          kick.resolvePlacement.mockRejectedValue(new Error('no worktree'))
        }
      ],
      [
        'start',
        () => {
          h.api.claudeStreamStart = vi.fn(async () => {
            throw new Error('spawn failed')
          })
        }
      ],
      [
        'history',
        () => {
          h.api.chatBuildHandoffContext = vi.fn(async () => {
            throw new Error('could not read the chat')
          })
        }
      ],
      [
        'send',
        () => {
          h.api.claudeStreamSendUser = vi.fn(async () => false)
        }
      ]
    ]

    it.each(steps)('%s: the chat is as it was, and the error says so', async (_name, fail) => {
      fail()
      await retry()

      expectUntouched(before)
      expect(alive).toBe(false)
      expect(notifyMock).toHaveBeenCalledTimes(1)
      const [error] = notifyMock.mock.calls[0]
      expect(error.title).toBe("Retry didn't start")
      expect(error.description).toContain('Nothing in this chat was changed.')
      expect(error.actions[0].label).toBe('Retry')
    })

    it.each([
      'Timed out waiting for turn:end/agent:complete/agent:error on stream:4b9001f1',
      'No conversation found with session ID: 4b9001f1-7c1e-4d0a-9a53-0d6f7f2c9f11'
    ])('says it in plain words: %s', async (message) => {
      h.api.claudeStreamStart = vi.fn(async () => {
        throw new Error(message)
      })
      await retry()
      const { title, description } = notifyMock.mock.calls[0][0]
      expect(`${title} ${description}`).not.toMatch(/turn:|agent:|stream:|4b9001f1/)
      expect(description).toMatch(/^The agent didn't take the question\. Nothing in this chat/)
    })

    it('process exit before the send: no error reply is left, and its reason is shown', async () => {
      h.api.claudeStreamStart = vi.fn(async () => {
        h.emitParserEvent(streamEvent('agent:error', TERM, { message: 'Not signed in' }))
      })
      h.api.claudeStreamSendUser = vi.fn(async () => false)
      await retry()

      expectUntouched(before)
      expect(notifyMock.mock.calls[0][0].description).toContain('Not signed in.')
    })

    it('the next message goes on in the old session', async () => {
      h.api.claudeStreamSendUser = vi.fn(async () => false)
      await retry()
      h.api.claudeStreamSendUser = vi.fn(async () => true)
      h.api.gitHeadSha = vi.fn(async () => 'abc')
      h.api.gitDiffNames = vi.fn(async () => [])

      const { useChatSend } = await import('../useChatSend')
      await useChatSend().sendMessage(CONV, {
        id: 'u4',
        text: 'next',
        agentPrompt: 'next',
        displayContent: 'next',
        queuedAt: ''
      })

      expect(mock('claudeStreamStart').mock.lastCall?.[0].resumeSessionId).toBe('sess-old')
      expect(mock('claudeStreamSendUser')).toHaveBeenCalledWith(CONV, 'next', undefined, 'u4')
    })

    it('a move that never happened is not told to the agent later', async () => {
      kick.resolvePlacement.mockImplementationOnce(async () => ({
        cwd: '/elsewhere',
        reason: 'fafo',
        at: 1
      }))
      h.api.claudeStreamSendUser = vi.fn(async () => false)
      await retry()
      expectUntouched(before)

      h.api.claudeStreamSendUser = vi.fn(async () => true)
      await retry()
      expect(mock('claudeStreamSendUser').mock.calls[0][1]).not.toContain('/elsewhere')
    })
  })

  describe('with a message queued', () => {
    const queued = (id: string): QueuedChatMessage => ({
      id,
      text: id,
      agentPrompt: id,
      displayContent: id,
      queuedAt: ''
    })
    const sentTexts = (): string[] =>
      mock('claudeStreamSendUser').mock.calls.map(([, text]) => text.split('\n').at(-1))
    async function settle(): Promise<void> {
      for (let i = 0; i < 10; i++) {
        await nextTick()
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
    }
    function answer(text: string): void {
      h.emitParserEvent(streamEvent('turn:start', TERM, { sessionId: 'sess-new' }))
      h.emitParserEvent(streamEvent('agent:reasoning', TERM, { content: text }))
      h.emitParserEvent(streamEvent('turn:end', TERM))
    }

    beforeEach(() => {
      h.api.gitHeadSha = vi.fn(async () => 'abc')
      h.api.gitDiffNames = vi.fn(async () => [])
      useQueueDrain()
    })

    it('sends it once the retried answer is finished, into a reply of its own', async () => {
      chat.ensureConvState(CONV).backgroundWaitTasks = [
        { id: 't1', taskType: 'local_bash', label: 'dev', startedAt: 0, status: 'running' }
      ]
      chat.enqueueMessage(CONV, queued('q1'))
      await retry()
      await settle()
      expect(sentTexts()).toEqual(['third question'])

      answer('new answer')
      await settle()
      expect(sentTexts()).toEqual(['third question', 'q1'])

      answer('queued answer')
      await settle()
      expect(
        chat
          .getMessagesFor(CONV)
          .slice(-4)
          .map((m) => m.content)
      ).toEqual(['third question', 'new answer', 'q1', 'queued answer'])
      expect(chat.getMessagesFor(CONV).some((m) => m.streaming)).toBe(false)
    })

    it('holds a message sent straight after the retry until that answer is finished', async () => {
      const retrying = retry()
      await useChatSend().sendOrQueue(CONV, queued('q1'))
      await retrying
      await useChatSend().sendOrQueue(CONV, queued('q2'))
      await settle()
      expect(sentTexts()).toEqual(['third question'])

      answer('new answer')
      await settle()
      expect(sentTexts()).toEqual(['third question', 'q1'])
      answer('first queued answer')
      await settle()
      expect(sentTexts()).toEqual(['third question', 'q1', 'q2'])
    })
  })

  it.each(['accepted', 'refused'])(
    'a late event from the old session opens no reply after a retry was %s',
    async (outcome) => {
      h.api.claudeStreamSendUser = vi.fn(async () => outcome === 'accepted')
      await retry()
      if (outcome === 'accepted') {
        h.emitParserEvent(streamEvent('turn:start', TERM, { sessionId: 'sess-new' }))
        h.emitParserEvent(streamEvent('agent:reasoning', TERM, { content: 'new answer' }))
        h.emitParserEvent(streamEvent('turn:end', TERM))
      }
      const before = ids()

      chat.ingestStreamEvent(streamEvent('agent:reasoning', TERM, { content: 'old answer' }))
      chat.ingestStreamEvent(streamEvent('agent:tool-result', TERM, { callId: 'old' }))
      await flushFrame()

      expect(ids()).toEqual(before)
      expect(chat.isStreamingFor(CONV)).toBe(false)
    }
  )

  describe('in the rewound session', () => {
    const REWIND = { sessionId: 'sess-old', entryId: 'e2', dropsMessageId: 'u3' }
    const starts = (): Record<string, unknown>[] =>
      mock('claudeStreamStart').mock.calls.map((c) => c[0])
    const answer = (...types: Parameters<typeof streamEvent>[0][]): void => {
      h.api.claudeStreamSendUser = vi.fn(async () => {
        h.emitParserEvent(streamEvent('turn:start', TERM, { sessionId: 'sess-new' }))
        for (const type of types) h.emitParserEvent(streamEvent(type, TERM, { content: 'again' }))
        return true
      })
    }
    const reply2 = (): ChatMessage => chat.getMessagesFor(CONV).find((m) => m.id === 'a2')!

    beforeEach(() => {
      reply2().rewindPoint = { end: { sessionId: 'sess-old', entryId: 'e2' } }
      answer('agent:reasoning', 'turn:end')
    })

    it('forks the session behind the last answer, and sends only the question', async () => {
      await retry()

      expect(starts()).toHaveLength(1)
      expect(starts()[0]).toMatchObject({
        resumeSessionId: 'sess-old',
        forkSession: true,
        rewind: REWIND
      })
      // No id: the forked session may still know the one of the first try.
      expect(mock('claudeStreamSendUser').mock.calls).toEqual([
        [CONV, 'third question', undefined, undefined]
      ])
      expect(savedIds).toMatchObject({ claude: 'sess-new' })
      expect(ids().slice(0, -1)).toEqual(['u1', 'a1', 'u2', 'a2', 'u3'])
      expect(chat.getMessagesFor(CONV).at(-1)?.rewindPoint?.from).toEqual(REWIND)
      expect(notifyMock).not.toHaveBeenCalled()
    })

    it('uses the same fork again for a second retry', async () => {
      await retry()
      await retry()
      expect(starts().map((s) => s.rewind)).toEqual([REWIND, REWIND])
    })

    it('keeps the old answer until the rewound session answers', async () => {
      answer()
      const done = retry()
      await vi.waitFor(() => expect(mock('claudeStreamSendUser')).toHaveBeenCalled())
      expect(ids().slice(0, -1)).toEqual(['u1', 'a1', 'u2', 'a2', 'u3', 'a3'])
      expect(savedIds).toBeUndefined()

      h.emitParserEvent(streamEvent('agent:thinking', TERM, { content: 'hm' }))
      await done
      expect(ids().slice(0, -1)).toEqual(['u1', 'a1', 'u2', 'a2', 'u3'])
    })

    /** One retry, whose second start gets the history as text. */
    async function expectFallback(): Promise<void> {
      await retry()
      expect(starts()).toHaveLength(2)
      expect(starts()[1]!.resumeSessionId).toBeUndefined()
      expect(starts()[1]!.rewind).toBeUndefined()
      const [, text] = mock('claudeStreamSendUser').mock.lastCall!
      expect(text).toContain('second answer')
      expect(text).not.toContain('third answer')
      expect(ids().slice(0, -1)).toEqual(['u1', 'a1', 'u2', 'a2', 'u3'])
      expect(chat.getMessagesFor(CONV).filter((m) => m.streaming)).toHaveLength(1)
      expect(notifyMock).not.toHaveBeenCalled()
    }

    it('sends the history when the CLI does not open the session', async () => {
      h.api.claudeStreamStart = vi.fn(async (opts: { rewind?: unknown }) => {
        alive = !opts.rewind
      })
      h.api.claudeStreamSendUser = vi.fn(async () => true)
      await expectFallback()
    })

    it.each(['turn:end', 'agent:error', 'agent:complete'] as const)(
      'sends the history when the rewound turn ends in %s before it says anything',
      async (type) => {
        h.api.claudeStreamSendUser = vi.fn(async () => {
          if (starts().length === 1) {
            h.emitParserEvent(streamEvent('turn:start', TERM, { sessionId: 'sess-bad' }))
            h.emitParserEvent(streamEvent(type, TERM, { message: 'rejected' }))
          }
          return true
        })
        await expectFallback()
        expect(savedIds).toEqual({})
      }
    )

    it.each<[string, () => void]>([
      ['no saved point', () => (reply2().rewindPoint = undefined)],
      [
        'an answer from another session',
        () => (reply2().rewindPoint = { end: { sessionId: 'sess-older', entryId: 'e2' } })
      ],
      ['another brand', () => (agent = MUSE)],
      [
        'an earlier question that has no answer',
        () => {
          const last = chat.getMessagesFor(CONV).find((m) => m.id === 'a3')!
          last.rewindPoint = { end: { sessionId: 'sess-old', entryId: 'e3' } }
          load([user('u4', 'never answered'), user('u5', 'last')])
        }
      ],
      ['the first question', () => load([user('u0', 'x')], `${CONV}-first`)]
    ])('sends the history with %s', async (name, change) => {
      change()
      h.api.claudeStreamSendUser = vi.fn(async () => true)
      await retry(name === 'the first question' ? `${CONV}-first` : CONV)
      expect(starts()[0]!.rewind).toBeUndefined()
    })

    it('Stop before the rewound answer leaves the chat as it was', async () => {
      answer()
      const done = retry()
      await vi.waitFor(() => expect(mock('claudeStreamSendUser')).toHaveBeenCalled())
      chat.stopCurrentTurn(CONV, { reason: 'user' })
      h.emitParserEvent(streamEvent('turn:end', TERM))
      await done
      expectUntouched(['u1', 'a1', 'u2', 'a2', 'u3', 'a3'])
      expect(starts()).toHaveLength(1)
    })

    it('saves where a stopped reply ends, once its turn does', async () => {
      h.api.chatSetRewindPoint = vi.fn(async () => {})
      chat.startAgentMessage(TERM, 'Opus', undefined, 'claude-opus', 'claude')
      h.emitParserEvent(streamEvent('agent:reasoning', TERM, { content: 'half' }))
      chat.stopCurrentTurn(CONV, { reason: 'user' })
      const end = { sessionId: 'sess-old', entryId: 'e9' }
      h.emitParserEvent(streamEvent('turn:end', TERM, { sessionEntry: end }))

      const stopped = chat.getMessagesFor(CONV).findLast((m) => m.role === 'agent')!
      expect(stopped.rewindPoint).toEqual({ end })
      await vi.waitFor(() =>
        expect(mock('chatSetRewindPoint')).toHaveBeenCalledWith(CONV, stopped.id, { end })
      )
    })
  })

  describe('after a turn that left something behind', () => {
    const edit = (callId: string, filePath: string): ChatMessagePart => ({
      type: 'tool-use',
      toolName: 'Edit',
      callId,
      summary: '',
      filePath
    })
    const diffCard = (...files: string[]): ChatMessagePart => ({
      type: 'diff-card',
      baselineSha: 'abc',
      cwd: '/old',
      files: files.map((filePath) => ({ filePath, patch: '', additions: 1, deletions: 0 }))
    })
    const last = (parts: ChatMessagePart[]): void => {
      chat.getMessagesFor(CONV).at(-1)!.parts = parts
    }
    const delegates = (running: number, queued = 0): void => {
      vi.spyOn(useBackgroundTasksStore(), 'delegateCounts').mockReturnValue({
        done: 0,
        failed: 0,
        running,
        queued,
        lost: 0
      })
    }
    const sent = (): string => mock('claudeStreamSendUser').mock.lastCall![1]

    it('asks before it touches anything, and says what it asks about', async () => {
      last([diffCard('src/queue.ts', 'src/types.ts')])
      delegates(1, 1)
      await retry()

      expect(mock('claudeStreamStart')).not.toHaveBeenCalled()
      expect(mock('claudeStreamEnd')).not.toHaveBeenCalled()
      expect(retryWarning(retryQuestionFor(CONV)!)).toBe(
        "This turn changed 2 files. Retrying doesn't undo them. It also stops 2 running delegates."
      )
    })

    it.each([
      [1, 0, "This turn changed 1 file. Retrying doesn't undo it."],
      [0, 1, 'Retrying stops 1 running delegate.'],
      [0, 3, 'Retrying stops 3 running delegates.']
    ])('%i files, %i delegates: %s', (files, running, text) => {
      expect(retryWarning({ replyId: 'a3', files, delegates: running })).toBe(text)
    })

    it('retries on a yes, and tells the agent which files to look at', async () => {
      last([diffCard('src/queue.ts', 'src/types.ts', 'a.ts')])
      await retry()
      await retry(CONV, { confirmed: true })

      expect(retryQuestionFor(CONV)).toBeNull()
      expect(sent()).toContain(
        'An earlier attempt at this already changed src/queue.ts, src/types.ts and a.ts. Look at them first.'
      )
      expect(sent().endsWith('third question')).toBe(true)
      expect(chat.getMessagesFor(CONV).find((m) => m.id === 'u3')?.content).toBe('third question')
    })

    it('does not ask again when that retry fails and is pressed from its error', async () => {
      last([diffCard('a.ts')])
      h.api.claudeStreamSendUser = vi.fn(async () => false)
      await retry(CONV, { confirmed: true })
      h.api.claudeStreamSendUser = vi.fn(async () => true)
      notifyMock.mock.calls[0][0].actions[0].onClick()
      await vi.waitFor(() => expect(mock('claudeStreamSendUser')).toHaveBeenCalled())
      expect(retryQuestionFor(CONV)).toBeNull()
    })

    it('counts a file once, and none whose edit failed or was only read', async () => {
      last([
        diffCard('src/queue.ts'),
        edit('1', '/old/src/queue.ts'),
        edit('2', '/old/src/new.ts'),
        edit('3', '/old/src/refused.ts'),
        { type: 'tool-result', callId: '3', content: 'refused', isError: true },
        { ...edit('4', '/old/src/read.ts'), toolName: 'Read' } as ChatMessagePart
      ])
      await retry()
      expect(retryQuestionFor(CONV)?.files).toBe(2)
      await retry(CONV, { confirmed: true })
      expect(sent()).toContain('already changed src/queue.ts and src/new.ts.')
    })

    it('names no more than 20 files', async () => {
      last([diffCard(...Array.from({ length: 25 }, (_, i) => `f${i}.ts`))])
      await retry(CONV, { confirmed: true })
      expect(sent()).toContain('f19.ts and 5 more. Look at them first.')
      expect(sent()).not.toContain('f20.ts')
    })

    it('starts at once when nothing was changed and nothing runs', async () => {
      last([{ ...edit('1', '/old/a.ts'), toolName: 'Read' } as ChatMessagePart])
      await retry()
      expect(retryQuestionFor(CONV)).toBeNull()
      expect(sent()).not.toContain('An earlier attempt')
    })

    it('drops the question once the chat has moved on', async () => {
      last([diffCard('a.ts')])
      await retry()
      expect(retryQuestionFor(CONV)).not.toBeNull()
      load([user('u4', 'never mind')])
      expect(retryQuestionFor(CONV)).toBeNull()
    })
  })

  describe('the earlier answer', () => {
    const NEW = { claude: 'sess-new', claudeAgentId: CLAUDE.id }
    const question = (): ChatMessage => chat.getMessagesFor(CONV).find((m) => m.id === 'u3')!
    const texts = (): string[] => chat.getMessagesFor(CONV).map((m) => m.content)
    const shows = (): number => mock('chatShowAnswer').mock.calls.length
    const send = async (text: string): Promise<void> => {
      h.api.gitHeadSha = vi.fn(async () => 'abc')
      h.api.gitDiffNames = vi.fn(async () => [])
      const { useChatSend } = await import('../useChatSend')
      await useChatSend().sendMessage(CONV, {
        id: 'u4',
        text,
        agentPrompt: text,
        displayContent: text,
        queuedAt: ''
      })
    }

    beforeEach(async () => {
      h.api.claudeStreamSendUser = vi.fn(async () => {
        h.emitParserEvent(streamEvent('turn:start', TERM, { sessionId: 'sess-new' }))
        h.emitParserEvent(streamEvent('agent:reasoning', TERM, { content: 'new answer' }))
        h.emitParserEvent(streamEvent('turn:end', TERM))
        return true
      })
      await retry(CONV, { confirmed: true })
      await vi.waitFor(() => expect(rows.at(-1)?.content).toBe('new answer'))
    })

    it('is put away with the session that ends with it', () => {
      expect(question().answers).toMatchObject({ shown: 2, total: 2 })
      expect(putAway).toMatchObject([
        { questionId: 'u3', sessionIds: OLD_SESSION, placement: { cwd: '/old' } }
      ])
      expect(savedIds).toMatchObject(NEW)
    })

    it('is deleted when the setting is off', async () => {
      useSettingsStore().set('chat.retry.keepAnswers', false)
      await retry(CONV, { confirmed: true })
      expect(mock('chatDeleteMessages').mock.lastCall![3]).toBeUndefined()
      expect(question().answers).toMatchObject({ shown: 2, total: 2 })
    })

    it('comes back with its session, and the next message goes on from it', async () => {
      await switchAnswer(CONV, -1)

      expect(alive).toBe(false)
      expect(texts().slice(-2)).toEqual(['third question', 'third answer'])
      expect(question().answers).toMatchObject({ shown: 1, total: 2 })
      expect(savedIds).toEqual(OLD_SESSION)

      await send('next')
      expect(mock('claudeStreamStart').mock.lastCall![0]).toMatchObject({
        resumeSessionId: 'sess-old'
      })
      expect(mock('claudeStreamSendUser').mock.lastCall![1]).toBe('next')
    })

    it('and back again to the newer one', async () => {
      await switchAnswer(CONV, -1)
      await switchAnswer(CONV, 1)
      expect(texts().at(-1)).toBe('new answer')
      expect(savedIds).toMatchObject(NEW)
      expect(putAway).toMatchObject([{ sessionIds: OLD_SESSION }])
    })

    it('tells the agent about files that the answer put away has changed since', async () => {
      const last = chat.getMessagesFor(CONV).at(-1)!
      last.parts = [{ type: 'tool-use', toolName: 'Write', summary: '', filePath: '/old/src/b.ts' }]
      await switchAnswer(CONV, -1)
      await send('next')
      expect(mock('claudeStreamSendUser').mock.lastCall![1]).toBe(
        'After your last answer, another attempt at the same question changed src/b.ts. Look at them first.\n\nnext'
      )
    })

    it('stays away while the agent answers, or while something it started runs', async () => {
      chat.startAgentMessage(TERM, 'Opus', undefined, 'claude-opus', 'claude')
      await switchAnswer(CONV, -1)
      chat.stopCurrentTurn(CONV, { reason: 'user' })
      vi.spyOn(useBackgroundTasksStore(), 'tasksFor').mockReturnValue([{} as BackgroundTask])
      await switchAnswer(CONV, -1)
      expect(shows()).toBe(0)
    })

    it('a double press moves once, and there is nothing before the first', async () => {
      await Promise.all([switchAnswer(CONV, -1), switchAnswer(CONV, -1)])
      expect(shows()).toBe(1)
      await switchAnswer(CONV, -1)
      expect(shows()).toBe(1)
    })

    it('cannot be shown once the chat has gone on', async () => {
      await send('next')
      expect(canSwitchAnswer(CONV, -1)).toBe(false)
    })

    it('leaves the chat as it was when the database refuses', async () => {
      h.api.chatShowAnswer = vi.fn(async () => {
        throw new Error('disk full')
      })
      const before = ids()
      await switchAnswer(CONV, -1)
      expect(ids()).toEqual(before)
      expect(chat.getChatSessionFor(CONV).sessionIds).toMatchObject(NEW)
      expect(notifyMock.mock.lastCall![0].title).toBe("Couldn't show the other answer")
      expect(chat.beginQueueDispatch(CONV)).toBe(true)
    })

    it('a retry of the earlier one keeps both, and names the files of both', async () => {
      chat.getMessagesFor(CONV).at(-1)!.parts = [
        { type: 'tool-use', toolName: 'Write', summary: '', filePath: '/old/src/b.ts' }
      ]
      await switchAnswer(CONV, -1)
      await retry()
      expect(retryQuestionFor(CONV)?.files).toBe(1)
      await retry(CONV, { confirmed: true })
      expect(mock('claudeStreamSendUser').mock.lastCall![1]).toContain('already changed src/b.ts.')
      expect(question().answers).toMatchObject({ shown: 3, total: 3, otherFiles: ['src/b.ts'] })
    })
  })

  it('Stop during setup counts as not accepted, and leaves no mark', async () => {
    let release = (): void => {}
    h.api.claudeStreamStart = vi.fn(async () => {
      alive = true
      await new Promise<void>((r) => (release = r))
    })
    const done = retry()
    await vi.waitFor(() => expect(mock('claudeStreamStart')).toHaveBeenCalled())
    expect(chat.isStreamingFor(CONV)).toBe(true)
    chat.stopCurrentTurn(CONV, { reason: 'user' })
    release()
    await done

    expect(mock('claudeStreamSendUser')).not.toHaveBeenCalled()
    expectUntouched(['u1', 'a1', 'u2', 'a2', 'u3', 'a3'])
    expect(notifyMock).not.toHaveBeenCalled()
  })

  it('can be stopped while the old session is still closing', async () => {
    h.api.claudeStreamEnd = vi.fn()
    const done = retry()
    await vi.waitFor(() => expect(mock('claudeStreamEnd')).toHaveBeenCalled())
    expect(chat.isStreamingFor(CONV)).toBe(true)
    chat.stopCurrentTurn(CONV, { reason: 'user' })
    alive = false
    h.emitParserEvent(streamEvent('agent:complete', TERM))
    await done

    expect(mock('claudeStreamStart')).not.toHaveBeenCalled()
    expectUntouched(['u1', 'a1', 'u2', 'a2', 'u3', 'a3'])
  })

  it('a double click starts one retry', async () => {
    await Promise.all([retry(), retry()])
    expect(mock('claudeStreamStart')).toHaveBeenCalledTimes(1)
    expect(mock('claudeStreamSendUser')).toHaveBeenCalledTimes(1)
  })

  it('leaves other chats free while one retries', async () => {
    const other = `${CONV}-other`
    load([user('x1', 'other question'), reply('y1', 'other answer')], other)
    let release = (): void => {}
    h.api.claudeStreamStart = vi.fn(() => new Promise<void>((r) => (release = r)))
    const done = retry()
    await vi.waitFor(() => expect(mock('claudeStreamStart')).toHaveBeenCalled())

    expect(chat.isStreamingFor(other)).toBe(false)
    expect(chat.beginQueueDispatch(other)).toBe(true)
    h.emitParserEvent(streamEvent('turn:start', streamTerminal(other), { sessionId: 'sess-x' }))
    expect(chat.getChatSessionFor(other).claudeSessionId).toBe('sess-x')
    release()
    await done
    expect(ids(other).slice(0, 2)).toEqual(['x1', 'y1'])
  })

  it('retries the last question even when it has no reply, not the turn before it', async () => {
    load([user('u4', 'never answered')])
    rows.unshift(...chat.getMessagesFor(CONV).slice(0, -1))
    await retry()

    expect(mock('claudeStreamSendUser').mock.calls[0][1].endsWith('never answered')).toBe(true)
    expect(ids().slice(0, -1)).toEqual(['u1', 'a1', 'u2', 'a2', 'u3', 'a3', 'u4'])
  })

  it('takes every reply of the turn, its markers and its dividers', async () => {
    const divider = (id: string, type: 'handoff-divider' | 'compaction-divider'): ChatMessage =>
      ({ id, role: 'system', content: type, timestamp: '', parts: [{ type }] }) as ChatMessage
    load([
      divider('h1', 'handoff-divider'),
      user('u4', 'long one'),
      { id: 'p1', role: 'system', content: 'Moved to a worktree', timestamp: '' },
      reply('a4', 'part one'),
      divider('c1', 'compaction-divider'),
      reply('a5', 'part two')
    ])
    await retry()

    expect(ids().slice(-3, -1)).toEqual(['u4', 'p1'])
    expect(mock('chatDeleteMessages').mock.calls[0][1].sort()).toEqual(['a4', 'a5', 'c1', 'h1'])
  })

  it('sends the images on the question again', async () => {
    agent = { ...CLAUDE, supportsVision: true }
    load([
      user('u4', 'what is this?', {
        parts: [{ type: 'image', dataUri: IMAGE, mediaType: 'image/png' }]
      }),
      reply('a4', 'a cat')
    ])
    await retry()

    expect(mock('claudeStreamSendUser').mock.calls[0][2]).toHaveLength(1)
    expect(chat.getMessagesFor(CONV).at(-2)?.parts).toHaveLength(1)
  })

  it('tells a brand that reads the database where the history ends', async () => {
    agent = OLLAMA
    for (const m of chat.getMessagesFor(CONV)) if (m.role === 'agent') Object.assign(m, OLLAMA)
    await retry()

    expect(mock('claudeStreamStart').mock.calls[0][0]).toMatchObject({
      brand: 'ollama',
      retryOfMessageId: 'u3'
    })
    expect(mock('claudeStreamSendUser')).toHaveBeenCalledWith(
      CONV,
      'third question',
      undefined,
      undefined
    )
  })

  it('keeps the old answer, above the new one, when the database refuses the swap', async () => {
    h.api.chatDeleteMessages = vi.fn(async () => {
      throw new Error('disk full')
    })
    await retry()

    expect(ids().slice(0, -1)).toEqual(['u1', 'a1', 'u2', 'a2', 'u3', 'a3'])
    expect(chat.isStreamingFor(CONV)).toBe(true)
  })

  describe('an agent without a stream session', () => {
    beforeEach(() => {
      kick.isStream = false
      alive = false
    })

    it('starts fresh, and only then takes the old answer out', async () => {
      kick.kickoff.mockImplementation(async () => {
        expect(rows).toHaveLength(6)
        chat.startAgentMessage('tab-1', 'Opus')
        return 'tab-1'
      })
      await retry()

      expect(kick.kickoff).toHaveBeenCalledWith(
        expect.objectContaining({ prompt: 'third question', userMsgId: 'u3', retry: true })
      )
      expect(rows.map((m) => m.id)).toEqual(['u1', 'a1', 'u2', 'a2', 'u3'])
      expect(ids()).toHaveLength(6)
    })

    it('leaves the chat as it was when the run cannot start', async () => {
      kick.kickoff.mockRejectedValue(new Error('no worktree'))
      await retry()

      expectUntouched(['u1', 'a1', 'u2', 'a2', 'u3', 'a3'])
      expect(notifyMock).toHaveBeenCalledTimes(1)
    })
  })
})
