import { beforeEach, describe, expect, it } from 'vitest'
import { isReactive } from 'vue'
import { setupHarness, streamTerminal, type ApiMock } from './_harness'
import { useChatStore, type QueuedChatMessage } from '../chat'

// ---------------------------------------------------------------------------
// Message queue (WS10-4) + push semantics (WS10-6).
//
// The store owns the queue data and the two invariants that protect it: a
// manual Stop must not be undone by the backlog firing, and two Chat panels
// bound to one conversation must not drain it concurrently. Dispatch itself
// lives in the composer and is not covered here.
// ---------------------------------------------------------------------------

function queued(id: string, text: string): QueuedChatMessage {
  return {
    id,
    text,
    agentPrompt: `<context/>\n\n${text}`,
    displayContent: text,
    queuedAt: '2026-06-01T00:00:00Z'
  }
}

describe('chat store — message queue', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
    chat.currentConversationId = 'conv-1'
  })

  it('keeps queued Codex work paused after an uncertain turn', () => {
    const term = streamTerminal('conv-1')
    chat.startAgentMessage(term, 'Codex', undefined, '', 'openai')
    chat.enqueueMessage('conv-1', queued('a', 'next'))
    chat.completeAgentMessage(term, true, 'error')
    expect(chat.isQueuePaused('conv-1')).toBe(true)
    expect(chat.getQueueFor('conv-1').map((m) => m.id)).toEqual(['a'])
  })

  it('queues per conversation and drains FIFO', () => {
    chat.enqueueMessage('conv-1', queued('a', 'first'))
    chat.enqueueMessage('conv-1', queued('b', 'second'))
    chat.enqueueMessage('conv-2', queued('c', 'other thread'))

    expect(chat.getQueueFor('conv-1').map((m) => m.id)).toEqual(['a', 'b'])
    expect(chat.getQueueFor('conv-2').map((m) => m.id)).toEqual(['c'])

    expect(chat.dequeueMessage('conv-1')?.id).toBe('a')
    expect(chat.dequeueMessage('conv-1')?.id).toBe('b')
    expect(chat.dequeueMessage('conv-1')).toBeNull()
    // A sibling conversation's queue is untouched.
    expect(chat.getQueueFor('conv-2')).toHaveLength(1)
  })

  it('takeQueued pulls one message out of order and leaves the rest', () => {
    chat.enqueueMessage('conv-1', queued('a', 'first'))
    chat.enqueueMessage('conv-1', queued('b', 'second'))
    chat.enqueueMessage('conv-1', queued('c', 'third'))

    expect(chat.takeQueued('conv-1', 'b')?.text).toBe('second')
    expect(chat.getQueueFor('conv-1').map((m) => m.id)).toEqual(['a', 'c'])
    // Already taken — a second push of the same id is a no-op, not a resend.
    expect(chat.takeQueued('conv-1', 'b')).toBeNull()
  })

  it('hands back plain objects, not reactive proxies, so image blocks survive IPC', () => {
    // A queued message with an image sat in the reactive queue; the item that
    // comes back out must be cloneable by ipcRenderer.invoke. A text-only
    // message would pass even against the old code (strings clone fine) — the
    // object-valued field is the whole test.
    const withImage = (id: string): QueuedChatMessage => ({
      ...queued(id, 'look at this'),
      imageBlocks: [
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA' } }
      ],
      parts: [{ type: 'image', dataUri: 'data:image/png;base64,AA', mediaType: 'image/png' }]
    })
    chat.enqueueMessage('conv-1', withImage('a'))
    chat.enqueueMessage('conv-1', withImage('b'))

    const dequeued = chat.dequeueMessage('conv-1')!
    expect(isReactive(dequeued)).toBe(false)
    expect(isReactive(dequeued.imageBlocks)).toBe(false)
    expect(isReactive(dequeued.parts)).toBe(false)
    expect(() => structuredClone(dequeued)).not.toThrow()

    const taken = chat.takeQueued('conv-1', 'b')!
    expect(isReactive(taken)).toBe(false)
    expect(isReactive(taken.imageBlocks)).toBe(false)
    expect(() => structuredClone(taken)).not.toThrow()
  })

  it('removeQueued and clearQueue discard without dispatching', () => {
    chat.enqueueMessage('conv-1', queued('a', 'first'))
    chat.enqueueMessage('conv-1', queued('b', 'second'))

    chat.removeQueued('conv-1', 'a')
    expect(chat.getQueueFor('conv-1').map((m) => m.id)).toEqual(['b'])

    chat.clearQueue('conv-1')
    expect(chat.getQueueFor('conv-1')).toEqual([])
  })

  it('a manual stop pauses the queue so the backlog does not undo it', () => {
    chat.startAgentMessage(streamTerminal('conv-1'), 'Claude')
    chat.enqueueMessage('conv-1', queued('a', 'first'))
    expect(chat.isQueuePaused('conv-1')).toBe(false)

    chat.stopCurrentTurn('conv-1')

    expect(chat.isQueuePaused('conv-1')).toBe(true)
    // Stop discards nothing the user typed.
    expect(chat.getQueueFor('conv-1')).toHaveLength(1)
    expect(h.api.claudeStreamInterrupt).toHaveBeenCalledWith('conv-1', { endCommands: true })
  })

  it('an empty queue is not paused by a stop — there is nothing to hold back', () => {
    chat.startAgentMessage(streamTerminal('conv-1'), 'Claude')
    chat.stopCurrentTurn('conv-1')
    expect(chat.isQueuePaused('conv-1')).toBe(false)
  })

  it('the push path stops the turn without pausing the queue', () => {
    chat.startAgentMessage(streamTerminal('conv-1'), 'Claude')
    chat.enqueueMessage('conv-1', queued('a', 'first'))

    chat.stopCurrentTurn('conv-1', { pauseQueue: false, endCommands: false })

    expect(chat.isQueuePaused('conv-1')).toBe(false)
    expect(h.api.claudeStreamInterrupt).toHaveBeenCalledWith('conv-1', { endCommands: false })
  })

  it('only one dispatch claim is granted at a time', () => {
    expect(chat.beginQueueDispatch('conv-1')).toBe(true)
    // A second Chat panel on the same conversation is refused.
    expect(chat.beginQueueDispatch('conv-1')).toBe(false)
    // A different conversation is unaffected.
    expect(chat.beginQueueDispatch('conv-2')).toBe(true)

    chat.endQueueDispatch('conv-1')
    expect(chat.beginQueueDispatch('conv-1')).toBe(true)
  })

  it('lists every idle conversation with a queue, focused or not', () => {
    chat.ensureConvState('conv-2')
    chat.ensureConvState('conv-3')
    chat.startAgentMessage(streamTerminal('conv-1'), 'Claude')
    chat.enqueueMessage('conv-1', queued('a', 'focused, still streaming'))
    chat.enqueueMessage('conv-2', queued('b', 'hidden, idle'))

    // conv-1 is mid-turn and conv-3 has nothing queued.
    expect(chat.idleQueuedConversationIds()).toEqual(['conv-2'])

    chat.stopCurrentTurn('conv-1', { pauseQueue: false })
    expect(chat.idleQueuedConversationIds().sort()).toEqual(['conv-1', 'conv-2'])

    // A Stop's pause and an in-flight dispatch both hold a queue back.
    chat.setQueuePaused('conv-2', true)
    expect(chat.beginQueueDispatch('conv-1')).toBe(true)
    expect(chat.idleQueuedConversationIds()).toEqual([])
  })

  it('requestQueuePush only signals when the focused conversation has something queued', () => {
    const before = chat.queuePushRequest
    expect(chat.requestQueuePush()).toBe(false)
    expect(chat.queuePushRequest).toBe(before)

    chat.enqueueMessage('conv-1', queued('a', 'first'))
    expect(chat.requestQueuePush()).toBe(true)
    expect(chat.queuePushRequest).toBe(before + 1)
  })
})
