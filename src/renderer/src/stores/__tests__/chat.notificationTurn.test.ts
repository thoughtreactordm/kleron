import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushFrame, setupHarness, streamEvent, streamTerminal, type ApiMock } from './_harness'
import { destroyStdoutParser, initStdoutParser } from '../../utils/stdoutParser'
import { useChatStore, type QueuedChatMessage } from '../chat'

const CONV = 'conv-notified'
const TERM = streamTerminal(CONV)
const TASK = { id: 't2', taskType: 'local_bash', label: 'tests', startedAt: 0, status: 'running' }

describe('a turn that answered nothing', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  const emit = (...args: Parameters<typeof streamEvent>): void =>
    h.emitParserEvent(streamEvent(...args))
  const agents = (): { content: string; streaming?: boolean }[] =>
    chat.getMessagesFor(CONV).filter((m) => m.role === 'agent')
  const finished = (): number => (h.api.notify as ReturnType<typeof vi.fn>).mock.calls.length

  beforeEach(() => {
    h = setupHarness()
    h.api.notify = vi.fn(async () => {})
    chat = useChatStore()
    chat.currentConversationId = CONV
    initStdoutParser()
    return () => destroyStdoutParser()
  })

  function send(): void {
    chat.addMessageTo(CONV, { id: 'u1', role: 'user', content: 'Continue', timestamp: 't' })
    chat.startAgentMessage(TERM, 'Claude', undefined, 'claude-opus', 'claude')
  }
  async function answer(text: string): Promise<void> {
    emit('turn:start', TERM)
    emit('agent:reasoning', TERM, { content: text })
    await flushFrame()
    emit('turn:end', TERM)
  }

  it.each(['turn:end', 'turn:waiting'] as const)(
    'keeps the reply to your message open through %s, for the real answer',
    async (type) => {
      send()
      emit('turn:start', TERM)
      emit(type, TERM, { answeredNothing: true, pendingTasks: [TASK] as never })
      expect(chat.isStreamingFor(CONV)).toBe(true)
      expect(chat.getWaitingTasksFor(CONV)).toEqual([])
      expect(finished()).toBe(0)

      await answer('carrying on')
      expect(agents().map((m) => [m.content, m.streaming])).toEqual([['carrying on', false]])
      expect(finished()).toBe(1)
    }
  )

  it('keeps a queued message waiting', async () => {
    send()
    const q: QueuedChatMessage = {
      id: 'q1',
      text: 'next',
      agentPrompt: 'next',
      displayContent: 'next',
      queuedAt: ''
    }
    chat.enqueueMessage(CONV, q)
    emit('turn:start', TERM)
    emit('turn:end', TERM, { answeredNothing: true })
    expect(chat.idleQueuedConversationIds()).toEqual([])

    await answer('done')
    expect(chat.idleQueuedConversationIds()).toEqual([CONV])
  })

  it('leaves Stop working before the real answer', () => {
    h.api.claudeStreamInterrupt = vi.fn(async () => {})
    send()
    emit('turn:start', TERM)
    emit('turn:end', TERM, { answeredNothing: true })
    chat.stopCurrentTurn(CONV, { reason: 'user' })

    expect(h.api.claudeStreamInterrupt).toHaveBeenCalled()
    expect(chat.isStreamingFor(CONV)).toBe(false)
  })

  it('adds no reply when nobody was waiting', () => {
    emit('turn:start', TERM)
    emit('turn:end', TERM, { answeredNothing: true })

    expect(agents()).toEqual([])
    expect(h.api.chatAddMessage).not.toHaveBeenCalled()
    expect(chat.isStreamingFor(CONV)).toBe(false)
    expect(finished()).toBe(0)
  })

  it('still says what the chat waits on when nobody was waiting', () => {
    emit('turn:start', TERM)
    emit('turn:waiting', TERM, { answeredNothing: true, pendingTasks: [TASK] as never })

    expect(agents()).toEqual([])
    expect(chat.getWaitingTasksFor(CONV)).toHaveLength(1)
  })

  it('drops only its own reply when a message was sent while it ran', async () => {
    emit('turn:start', TERM)
    send()
    emit('turn:end', TERM, { answeredNothing: true })
    expect(chat.isStreamingFor(CONV)).toBe(true)

    await answer('the answer')
    expect(agents().map((m) => m.content)).toEqual(['the answer'])
  })

  it('shows a real empty reply, and one that answered in a turn nobody asked for', async () => {
    send()
    emit('turn:start', TERM)
    emit('turn:end', TERM)
    expect(agents().map((m) => m.streaming)).toEqual([false])

    await answer('the build passed')
    expect(agents().at(-1)?.content).toBe('the build passed')
  })
})
