// Every quit Kleron starts must pass this guard first. It never cancels `before-quit`: other
// listeners run regardless, so that would half-tear the app, and signal or logout quits go through
// unasked. The close proceeds on a timeout, which `close-ack` stops only once a prompt shows.

import { app, type BrowserWindow } from 'electron'
import { onIpcMessage } from '../ipc/typedIpc'

const ACK_TIMEOUT_MS = 5000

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
    // A window hidden to the tray (Familiar) can't show its prompt.
    if (!win.isVisible()) win.show()
    win.webContents.send('app:request-close')
    ackTimer = setTimeout(() => {
      // Logged so a stalled pre-close check shows up in diagnostics.jsonl.
      console.warn(`[closeGuard] no answer from the renderer in ${ACK_TIMEOUT_MS} ms; closing`)
      proceed(win)
    }, ACK_TIMEOUT_MS)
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
  app.on('before-quit', () => {
    if (confirmed) return
    confirmed = true
    pending = false
    clearAckTimer()
  })

  // The renderer is handling it (and may be waiting on the user): stop the
  // no-answer timeout.
  onIpcMessage('app:close-ack', () => clearAckTimer())
  onIpcMessage('app:close-response', (_event, proceedWithClose: boolean) => {
    if (proceedWithClose) {
      proceed(getWindow())
      return
    }
    pending = false
    quitting = false
    clearAckTimer()
  })
}
