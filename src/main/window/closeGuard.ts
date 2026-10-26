// =============================================================================
// Close guard (WS24-13) — lets the renderer ask about unapplied chat worktree
// changes before the main window closes or the app quits.
// =============================================================================
// The guard runs on the window's `close` event (the X button, and on Linux and
// Windows the path every quit takes) and on Kleron's own Quit entries (the macOS
// app menu and the tray). It deliberately never cancels `before-quit`: other
// `before-quit` listeners (PTYs, previews) run regardless of preventDefault, so a
// quit cancelled there would still tear half the app down.
//
// Every quit Kleron starts passes the guard before `app.quit()`. A `before-quit`
// the guard hasn't approved therefore came from outside: SIGTERM or SIGINT
// (Electron turns both into a quit, before any Node signal handler runs), OS
// logout, or the macOS dock. Those go through unasked; cancelling them would
// leave a process only SIGKILL can stop.
//
// If the renderer never answers (crashed, hung, mid-reload, or a check that
// stalls), the close goes ahead after a short timeout, so nothing in the
// renderer can trap the window. The renderer stops that timeout (`close-ack`)
// only once it shows a prompt that waits on the user.
// =============================================================================

import { app, ipcMain, type BrowserWindow } from 'electron'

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
    // A window hidden to the tray (Familiar, §5.9) can't show its prompt.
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

/** Resolves false to cancel the quit. Asked before the renderer is. */
export type QuitPrompt = () => Promise<boolean>

let quitPrompt: QuitPrompt | null = null

/** Install the one quit prompt (Familiar's, while runs are active). */
export function setQuitPrompt(prompt: QuitPrompt | null): void {
  quitPrompt = prompt
}

/** Quit through the guard. Used by Kleron's own Quit menu and tray entries. */
export function guardedQuit(win: BrowserWindow | null): void {
  const quit = (): void => {
    if (mayClose(win, true)) app.quit()
  }
  if (!quitPrompt) return quit()
  quitPrompt().then(
    (go) => {
      if (go) quit()
    },
    (err) => {
      console.error('[closeGuard] quit prompt failed; quitting:', err)
      quit()
    }
  )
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
