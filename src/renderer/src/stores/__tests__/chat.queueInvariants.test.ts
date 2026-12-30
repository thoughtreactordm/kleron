import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, streamTerminal, type ApiMock } from './_harness'
import { useChatStore, type QueuedChatMessage } from '../chat'

function queued(id: string, text: string): QueuedChatMessage {
  return {
    id,
    text,
    agentPrompt: text,
    displayContent: text,
    queuedAt: '2026-06-01T00:00:00Z'
  }
}

describe('chat queue invariants', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>
  const CONV = 'conv-q'
  const TERM = streamTerminal(CONV)

  beforeEach(async () => {
    h = setupHarness()
    chat = useChatStore()
    chat.currentConversationId = CONV
    await chat.init()
  })

  const streamingIds = (): string[] =>
    chat
      .getMessagesFor(CONV)
      .filter((m) => m.streaming)
      .map((m) => m.id)

  it('the queue stays gated on the dispatched bubble, not on any closer', async () => {
    // The agent woke by itself, then the user pushed a message.
    chat.startAgentMessage(TERM, 'Claude')
    chat.ensureConvState(CONV).messages[0]!.parts = [
      { type: 'thinking', text: 'about the command' }
    ]
    chat.enqueueMessage(CONV, queued('q1', 'next'))
    const pushed = chat.startAgentMessage(TERM, 'Claude')

    chat.completeAgentMessage(TERM, false)
    expect(chat.idleQueuedConversationIds()).not.toContain(CONV)
    expect(chat.queueBlockedFor(CONV)).toBe(true)

    chat.completeAgentMessage(TERM, false)
    expect(chat.idleQueuedConversationIds()).toContain(CONV)
    expect(pushed).toBeTruthy()
  })

  it('a parked turn (background tasks) is not idle, and stops blocking when they clear', () => {
    chat.startAgentMessage(TERM, 'Claude')
    chat.enqueueMessage(CONV, queued('q1', 'next'))
    chat.ensureConvState(CONV).backgroundWaitTasks = [
      { id: 't1', taskType: 'local_bash', label: 'tests', startedAt: 0, status: 'running' }
    ]
    chat.completeAgentMessage(TERM, false)

    expect(chat.isStreamingFor(CONV)).toBe(false)
    expect(chat.idleQueuedConversationIds()).not.toContain(CONV)
    expect(chat.queueBlockedFor(CONV)).toBe(true)

    ;(h.api.claudeStreamInterrupt as ReturnType<typeof vi.fn>).mockResolvedValue(undefined)
    chat.stopParkedTurn(CONV)
    expect(chat.queueBlockedFor(CONV)).toBe(false)
    chat.setQueuePaused(CONV, false)
    expect(chat.idleQueuedConversationIds()).toContain(CONV)
  })

  it('starting a bubble retires an empty non-token predecessor (spliced, not persisted)', () => {
    const first = chat.startAgentMessage(TERM, 'Claude')
    // The awaited bubble is never retired, so clear the claim to reach the case.
    chat.ensureConvState(CONV).awaitingPlaceholderId = null
    const second = chat.startAgentMessage(TERM, 'Claude')

    expect(streamingIds()).toEqual([second])
    expect(chat.getMessagesFor(CONV).map((m) => m.id)).not.toContain(first)
    const persisted = (h.api.chatAddMessage as ReturnType<typeof vi.fn>).mock.calls
    expect(persisted.some((call) => JSON.stringify(call).includes(first))).toBe(false)
  })

  it('a non-empty predecessor stays open beside the new bubble', async () => {
    const first = chat.startAgentMessage(TERM, 'Claude')
    chat.ensureConvState(CONV).messages[0]!.parts = [
      { type: 'thinking', text: 'about the command' }
    ]
    const second = chat.startAgentMessage(TERM, 'Claude')

    expect(new Set(streamingIds())).toEqual(new Set([first, second]))
  })

  it('a turn-end closer splices empty non-token extras but keeps the awaiting bubble', async () => {
    const first = chat.startAgentMessage(TERM, 'Claude')
    chat.ensureConvState(CONV).messages[0]!.parts = [
      { type: 'thinking', text: 'about the command' }
    ]
    const second = chat.startAgentMessage(TERM, 'Claude')
    const third = chat.startAgentMessage(TERM, 'Claude')
    expect(streamingIds()).toEqual([first, second, third])

    chat.completeAgentMessage(TERM, false)

    expect(streamingIds()).toEqual([third])
    expect(chat.getMessagesFor(CONV).map((m) => m.id)).not.toContain(second)
    expect(chat.queueBlockedFor(CONV)).toBe(true)
  })

  it('a session-end closer leaves zero streaming placeholders', async () => {
    chat.startAgentMessage(TERM, 'Claude')
    chat.ensureConvState(CONV).messages[0]!.parts = [{ type: 'thinking', text: 'work' }]
    chat.startAgentMessage(TERM, 'Claude')

    chat.completeAgentMessage(TERM, true, 'completed')

    expect(streamingIds()).toEqual([])
    expect(chat.queueBlockedFor(CONV)).toBe(false)
  })

  it('release: Stop, error, session end and idle timeout all ungate the queue', () => {
    chat.startAgentMessage(TERM, 'Claude')
    chat.enqueueMessage(CONV, queued('q1', 'next'))
    expect(chat.queueBlockedFor(CONV)).toBe(true)
    chat.stopCurrentTurn(CONV, { pauseQueue: false, reason: 'push' })
    expect(chat.queueBlockedFor(CONV)).toBe(false)

    chat.startAgentMessage(TERM, 'Claude')
    expect(chat.queueBlockedFor(CONV)).toBe(true)
    chat.completeAgentMessage(TERM, true, 'error')
    expect(chat.queueBlockedFor(CONV)).toBe(false)

    chat.startAgentMessage(TERM, 'Claude')
    expect(chat.queueBlockedFor(CONV)).toBe(true)
    chat.endSession(CONV, 'user-stop')
    expect(chat.queueBlockedFor(CONV)).toBe(false)

    chat.startAgentMessage(TERM, 'Claude')
    expect(chat.queueBlockedFor(CONV)).toBe(true)
    h.emitStreamIdleEnd({ conversationId: CONV, terminalId: TERM })
    expect(chat.queueBlockedFor(CONV)).toBe(false)
  })

  it('release: a lost completion cannot wedge the queue (stale token self-heals)', () => {
    chat.startAgentMessage(TERM, 'Claude')
    chat.enqueueMessage(CONV, queued('q1', 'next'))
    const convState = chat.ensureConvState(CONV)
    const bubble = convState.messages.find((m) => m.streaming)!
    bubble.streaming = false
    convState.streamingTurnTerminalId = null
    expect(chat.queueBlockedFor(CONV)).toBe(false)
    expect(chat.idleQueuedConversationIds()).toContain(CONV)
  })
})
