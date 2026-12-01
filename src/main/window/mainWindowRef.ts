import type { BrowserWindow } from 'electron'

// The main window handle, held below WindowManager so PopoutWindowManager can
// read it without importing WindowManager, which imports PopoutWindowManager
// to close popouts with the main window (WS47-2). WindowManager re-exports
// `getMainWindow`, so callers keep importing it from there.

let mainWindow: BrowserWindow | null = null

export function getMainWindow(): BrowserWindow | null {
  return mainWindow
}

/** WindowManager calls this when it creates the main window. */
export function setMainWindow(win: BrowserWindow): void {
  mainWindow = win
}
