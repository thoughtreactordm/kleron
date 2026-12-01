// FIFO queue of messages typed mid-turn (WS47-6).

import { ref, toRaw } from 'vue'
import { DRAFT_KEY, type QueuedChatMessage } from './shared'
import type { QueueContext } from './context'

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the API is the inferred return; see ./context
export function createQueue(c: QueueContext) {
  const { _currentConvId, convStates, readState } = c

  // ── Message queue (WS10-4) ───────────────────────────────────────────────
  //
  // The composer is always enabled. Submitting while a turn runs appends here
  // instead of being rejected. The store owns only the data; `useQueueDrain`
  // (installed once in App.vue) sends the next message for every conversation
  // whose turn has ended, whether or not a Chat panel shows it.

  function getQueueFor(convId: string | null): QueuedChatMessage[] {
    return readState(convId).messageQueue
  }

  function enqueueMessage(convId: string | null, msg: QueuedChatMessage): void {
    readState(convId).messageQueue.push(msg)
  }

  function isQueuePaused(convId: string | null): boolean {
    return readState(convId).queuePaused
  }

  /**
   * Claim the right to dispatch a queued message. Synchronous test-and-set:
   * returns false when another panel already holds the claim. Always pair with
   * `endQueueDispatch` in a `finally`.
   */
  function beginQueueDispatch(convId: string | null): boolean {
    const state = readState(convId)
    if (state.queueDispatching) return false
    state.queueDispatching = true
    return true
  }

  function endQueueDispatch(convId: string | null): void {
    readState(convId).queueDispatching = false
  }

  function setQueuePaused(convId: string | null, paused: boolean): void {
    readState(convId).queuePaused = paused
  }

  /**
   * Conversations ready to send their next queued message: something queued, no
   * turn running, not paused by a Stop, and no dispatch already claimed. Read
   * reactively by `useQueueDrain`, so a turn that ends in a hidden chat still
   * drains its queue.
   */
  function idleQueuedConversationIds(): string[] {
    const ids: string[] = []
    for (const [key, state] of convStates) {
      if (key === DRAFT_KEY || state.messageQueue.length === 0) continue
      if (state.queuePaused || state.queueDispatching) continue
      if (state.activeTerminalId !== null || state.streamingTurnTerminalId !== null) continue
      ids.push(key)
    }
    return ids
  }

  /**
   * Pop the next queued message (FIFO). Returns null when the queue is empty.
   *
   * Unwrapped with `toRaw`: an element read through the reactive queue comes
   * back as a Vue proxy, and its object-valued fields (`imageBlocks`, `parts`)
   * are then handed to `ipcRenderer.invoke`, whose structured clone rejects
   * proxies with "An object could not be cloned". The direct send path never
   * touches the store, which is why only queued messages with images failed.
   */
  function dequeueMessage(convId: string | null): QueuedChatMessage | null {
    const next = readState(convId).messageQueue.shift()
    return next ? toRaw(next) : null
  }

  /**
   * Remove a specific queued message and hand it back — the "push" path, where
   * the user promotes a message out of order to interrupt the running turn.
   * Unwrapped for the same reason as `dequeueMessage`.
   */
  function takeQueued(convId: string | null, id: string): QueuedChatMessage | null {
    const queue = readState(convId).messageQueue
    const idx = queue.findIndex((m) => m.id === id)
    const taken = idx === -1 ? undefined : queue.splice(idx, 1)[0]
    return taken ? toRaw(taken) : null
  }

  function removeQueued(convId: string | null, id: string): void {
    const queue = readState(convId).messageQueue
    const idx = queue.findIndex((m) => m.id === id)
    if (idx !== -1) queue.splice(idx, 1)
  }

  function clearQueue(convId: string | null): void {
    readState(convId).messageQueue = []
  }

  /**
   * Bumped by the command palette / shortcut to push the focused conversation's
   * next queued message. Dispatch itself needs composer context (agent kickoff,
   * spawned-panel binding), so the store only raises the request and Chat.vue
   * performs it — same shape as `scrollGeneration`.
   */
  const queuePushRequest = ref(0)

  /** Returns false when the focused conversation has nothing queued. */
  function requestQueuePush(): boolean {
    if (getQueueFor(_currentConvId.value).length === 0) return false
    queuePushRequest.value++
    return true
  }

  return {
    getQueueFor,
    enqueueMessage,
    isQueuePaused,
    beginQueueDispatch,
    endQueueDispatch,
    setQueuePaused,
    idleQueuedConversationIds,
    dequeueMessage,
    takeQueued,
    removeQueued,
    clearQueue,
    queuePushRequest,
    requestQueuePush
  }
}
