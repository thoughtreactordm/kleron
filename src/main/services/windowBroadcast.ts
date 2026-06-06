import { BrowserWindow } from 'electron'
import { getMainWindow } from '../window/WindowManager'
import { getPopoutWindows } from '../window/PopoutWindowManager'

/**
 * Send an IPC message to all open windows (main + popouts).
 * Silently skips destroyed windows.
 */
export function broadcast(channel: string, ...args: unknown[]): void {
  const targets: BrowserWindow[] = []

  const main = getMainWindow()
  if (main && !main.isDestroyed()) targets.push(main)

  for (const [, win] of getPopoutWindows()) {
    if (!win.isDestroyed()) targets.push(win)
  }

  for (const win of targets) {
    win.webContents.send(channel, ...args)
  }
}
