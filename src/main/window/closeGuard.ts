// =============================================================================
// Close guard (WS24-13) — lets the renderer ask about unapplied chat worktree
// changes before the main window closes or the app quits.
// =============================================================================
// The guard runs on the window's `close` event (the X button, and on Linux and
// Windows the path every quit takes) and on Kleron's own Quit entries (the macOS
// app menu and the tray). It deliberately does NOT hook `before-quit`: other
// `before-quit` listeners (PTYs, previews) run regardless of preventDefault, so a
// quit cancelled there would still tear half the app down.
//
// If the renderer never answers (crashed, hung, mid-reload), the close goes
// ahead after a short timeout, so a broken renderer can never trap the window.
// =============================================================================

import { app, ipcMain, type BrowserWindow } from 'electron'

const ACK_TIMEOUT_MS = 3000

let confirmed = false
let quitting = false
let pending = false
let ackTimer: NodeJS.Timeout | null = null

function clearAckTimer(): void {
  if (ackTimer) clearTimeout(ackTimer)
  ackTimer = null
}

function proceed(win: BrowserWindow | null): void {
  confirmed = true
  pending = false
  clearAckTimer()
  if (quitting) app.quit()
  else if (win && !win.isDestroyed()) win.close()
}

/**
 * Whether the window may close right now. When it may not, the renderer is
 * asked (once, however often this is called) and the close resumes on its
 * answer. `viaQuit` makes an approved close quit the whole app.
 */
export function mayClose(win: BrowserWindow | null, viaQuit: boolean): boolean {
  if (confirmed || !win || win.isDestroyed() || win.webContents.isCrashed()) return true
  if (viaQuit) quitting = true
  if (!pending) {
    pending = true
    win.webContents.send('app:request-close')
    ackTimer = setTimeout(() => proceed(win), ACK_TIMEOUT_MS)
  }
  return false
}

/** Re-arm for a new window (macOS keeps the app alive after its window closes). */
export function resetCloseGuard(): void {
  confirmed = false
  quitting = false
  pending = false
  clearAckTimer()
}

/** Quit through the guard. Used by Kleron's own Quit menu and tray entries. */
export function guardedQuit(win: BrowserWindow | null): void {
  if (mayClose(win, true)) app.quit()
}

export function registerCloseGuard(getWindow: () => BrowserWindow | null): void {
  // The renderer is handling it (and may be waiting on the user): stop the
  // no-answer timeout.
  ipcMain.on('app:close-ack', () => clearAckTimer())
  ipcMain.on('app:close-response', (_event, proceedWithClose: boolean) => {
    if (proceedWithClose) {
      proceed(getWindow())
      return
    }
    pending = false
    quitting = false
    clearAckTimer()
  })
}
