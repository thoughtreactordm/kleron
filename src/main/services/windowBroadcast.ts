import type { BrowserWindow } from 'electron'

/** Main-process tap for broadcast channels (e.g. LocalAgentExecutor ↔ parser:event). */
export type BroadcastListener = (channel: string, args: unknown[]) => void

const listeners = new Set<BroadcastListener>()

/**
 * Supplies the windows a broadcast reaches. Registered at wiring time in
 * `src/main/index.ts` (main window, popouts) so this module never imports the
 * window managers, which would close a runtime import cycle (WS47-2).
 */
export type BroadcastTarget = () => Iterable<BrowserWindow | null | undefined>

const targetSources = new Set<BroadcastTarget>()

/** Add a source of broadcast windows. Returns an unregister function. */
export function registerBroadcastTarget(fn: BroadcastTarget): () => void {
  targetSources.add(fn)
  return () => {
    targetSources.delete(fn)
  }
}

/** Subscribe to every `broadcast()` call. Returns an unsubscribe function. */
export function onBroadcast(listener: BroadcastListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function notifyListeners(channel: string, args: unknown[]): void {
  for (const listener of listeners) {
    try {
      listener(channel, args)
    } catch (err) {
      console.error('[broadcast] listener error', err)
    }
  }
}

function sendToWindows(channel: string, args: unknown[]): void {
  for (const targets of targetSources) {
    for (const win of targets()) {
      if (win && !win.isDestroyed()) win.webContents.send(channel, ...args)
    }
  }
}

/**
 * Send an IPC message to all open windows (main + popouts).
 * Silently skips destroyed windows. Also fans out to {@link onBroadcast} listeners
 * so main-process consumers (the executors) can observe the same events.
 *
 * Anything queued by {@link queueBroadcast} / {@link queueBroadcastText} goes
 * out first, so a direct send (`terminal:exit`, `stream:idle-end`) never
 * overtakes the stream events queued before it.
 */
export function broadcast(channel: string, ...args: unknown[]): void {
  flushQueuedBroadcasts()
  notifyListeners(channel, args)
  sendToWindows(channel, args)
}

// ---------------------------------------------------------------------------
// Batched broadcasts (WS48-5) — the one IPC batcher every stream source uses.
// ---------------------------------------------------------------------------
// A busy turn emits an event per token and a terminal a chunk per read. Sent
// one by one they flood the renderer's event loop, so they queue here and go
// out at most once per BATCH_WINDOW_MS: the first item after a quiet spell
// leaves on the next event-loop turn (keystroke echo stays instant), and a
// sustained stream is capped at one message per channel (per terminal for
// text) per frame. Main-process listeners see the batch at the same moment,
// never from inside the emitter: an executor that stops a session on
// `turn:end` must not re-enter the parser mid-feed.

/** One frame: the most often a batched channel reaches a window. */
export const BATCH_WINDOW_MS = 16

type QueuedBroadcast =
  | { kind: 'list'; channel: string; items: unknown[] }
  | { kind: 'text'; channel: string; id: string; data: string }

/** Insertion-ordered, so a flush sends channels in the order they first queued. */
const queued = new Map<string, QueuedBroadcast>()
let cancelScheduled: (() => void) | null = null
let lastFlushAt = -Infinity

function scheduleFlush(): void {
  if (cancelScheduled) return
  // Clamped: a wall clock set back must not stall the queue.
  const wait = Math.min(lastFlushAt + BATCH_WINDOW_MS - Date.now(), BATCH_WINDOW_MS)
  if (wait > 0) {
    const timer = setTimeout(flushQueuedBroadcasts, wait)
    cancelScheduled = () => clearTimeout(timer)
  } else {
    const immediate = setImmediate(flushQueuedBroadcasts)
    cancelScheduled = () => clearImmediate(immediate)
  }
}

/** Send everything queued now. {@link broadcast} calls it before every direct send. */
export function flushQueuedBroadcasts(): void {
  cancelScheduled?.()
  cancelScheduled = null
  if (queued.size === 0) return
  lastFlushAt = Date.now()
  const batch = [...queued.values()]
  queued.clear()
  for (const entry of batch) {
    const args = entry.kind === 'list' ? [entry.items] : [{ id: entry.id, data: entry.data }]
    notifyListeners(entry.channel, args)
    sendToWindows(entry.channel, args)
  }
}

/**
 * Queue one item on a channel whose payload is an array (`parser:event`). A
 * flush sends every item queued since the last one as a single array, in order.
 */
export function queueBroadcast(channel: string, item: unknown): void {
  const entry = queued.get(channel)
  if (entry?.kind === 'list') entry.items.push(item)
  else queued.set(channel, { kind: 'list', channel, items: [item] })
  scheduleFlush()
}

/**
 * Queue a text chunk for `{ id, data }` channels (`terminal:data`): chunks for
 * the same id are joined, so a flush sends one message per id.
 */
export function queueBroadcastText(channel: string, id: string, data: string): void {
  const key = `${channel}\0${id}`
  const entry = queued.get(key)
  if (entry?.kind === 'text') entry.data += data
  else queued.set(key, { kind: 'text', channel, id, data })
  scheduleFlush()
}
