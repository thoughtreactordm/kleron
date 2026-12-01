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

/**
 * Send an IPC message to all open windows (main + popouts).
 * Silently skips destroyed windows. Also fans out to {@link onBroadcast} listeners
 * so main-process consumers (the executors) can observe the same events.
 */
export function broadcast(channel: string, ...args: unknown[]): void {
  for (const listener of listeners) {
    try {
      listener(channel, args)
    } catch (err) {
      console.error('[broadcast] listener error', err)
    }
  }

  for (const targets of targetSources) {
    for (const win of targets()) {
      if (win && !win.isDestroyed()) win.webContents.send(channel, ...args)
    }
  }
}
