// FIFO queue of messages typed mid-turn.

import { ref, toRaw } from 'vue'
import { DRAFT_KEY, type QueuedChatMessage } from './shared'
import type { QueueContext } from './context'

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the API is the inferred return; see ./context
export function createQueue(c: QueueContext) {
  const { _currentConvId, convStates, readState } = c

  // The composer is always enabled: submitting mid-turn appends here instead of being rejected.
  // The store owns only the data; `useQueueDrain` (installed once in App.vue) sends the next
  // message for each conversation whose turn has ended, shown or not.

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

  /** Reads the bubble itself, so a completion that never cleared the token can't hold the queue for good. */
  function awaitingReplyFor(convId: string | null): boolean {
    const state = readState(convId)
    const awaitingId = state.awaitingPlaceholderId
    if (!awaitingId) return false
    return state.messages.some((m) => m.id === awaitingId && m.streaming)
  }

  /** A message sent by hand doesn't wait for background tasks: one can be a dev server that never ends. */
  function queueBlockedFor(convId: string | null): boolean {
    return readState(convId).backgroundWaitTasks.length > 0 || awaitingReplyFor(convId)
  }

  /**
   * Conversations ready to send their next queued message: something queued, no turn running, not
   * paused by a Stop, and no dispatch claimed. Read reactively by `useQueueDrain`, so a turn
   * ending in a hidden chat still drains.
   */
  function idleQueuedConversationIds(): string[] {
    const ids: string[] = []
    for (const [key, state] of convStates) {
      if (key === DRAFT_KEY || state.messageQueue.length === 0) continue
      if (state.queuePaused || state.queueDispatching) continue
      if (state.activeTerminalId !== null || state.streamingTurnTerminalId !== null) continue
      if (queueBlockedFor(key)) continue
      ids.push(key)
    }
    return ids
  }

  /**
   * Pop the next queued message (FIFO), or null when empty. Unwrapped with `toRaw`: a reactive
   * proxy's `imageBlocks` and `parts` fail `ipcRenderer.invoke`'s structured clone ("An object
   * could not be cloned").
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
   * Bumped by the command palette or shortcut to push the focused conversation's next queued
   * message. The store only raises the request: Chat.vue performs the dispatch, which needs
   * composer context. Same shape as `scrollGeneration`.
   */
  const queuePushRequest = ref(0)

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
    awaitingReplyFor,
    queueBlockedFor,
    dequeueMessage,
    takeQueued,
    removeQueued,
    clearQueue,
    queuePushRequest,
    requestQueuePush
  }
}
