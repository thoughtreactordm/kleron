import type { BrowserWindow } from 'electron'

// Held here, below WindowManager, so PopoutWindowManager can read it without importing
// WindowManager, which imports PopoutWindowManager to close popouts with the main window.
// WindowManager re-exports `getMainWindow`, so callers keep importing it from there.

let mainWindow: BrowserWindow | null = null

export function getMainWindow(): BrowserWindow | null {
  return mainWindow
}

/** WindowManager calls this when it creates the main window. */
export function setMainWindow(win: BrowserWindow): void {
  mainWindow = win
}
