import { BrowserWindow } from 'electron'
import { getMainWindow } from '../window/WindowManager'
import { getPopoutWindows } from '../window/PopoutWindowManager'

/** Main-process tap for broadcast channels (e.g. LocalAgentExecutor ↔ parser:event). */
export type BroadcastListener = (channel: string, args: unknown[]) => void

const listeners = new Set<BroadcastListener>()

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
 * so main-process consumers (Ouro executors) can observe the same events.
 */
export function broadcast(channel: string, ...args: unknown[]): void {
  for (const listener of listeners) {
    try {
      listener(channel, args)
    } catch (err) {
      console.error('[broadcast] listener error', err)
    }
  }

  const targets: BrowserWindow[] = []

  const main = getMainWindow()
  if (main && !main.isDestroyed()) targets.push(main)

  for (const [, entry] of getPopoutWindows()) {
    if (!entry.win.isDestroyed()) targets.push(entry.win)
  }

  for (const win of targets) {
    win.webContents.send(channel, ...args)
  }
}
