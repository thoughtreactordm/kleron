// =============================================================================
// Window / platform IPC — window:setTitle, window:setTitleBarOverlay, the
// platform:windowsBuild sync query, and the ping test handler.
// =============================================================================
// Extracted verbatim from src/main/index.ts. Channel strings, the synchronous
// returnValue contract for platform:windowsBuild, and the darwin guard on the
// title-bar overlay are preserved exactly.
// =============================================================================

import { ipcMain } from 'electron'
import os from 'os'
import { getMainWindow } from '../window/WindowManager'

export function registerWindowHandlers(): void {
  // IPC test
  ipcMain.on('ping', () => console.log('pong'))

  ipcMain.on('platform:windowsBuild', (event) => {
    event.returnValue =
      process.platform === 'win32' ? Number(os.release().split('.').pop()) || 0 : 0
  })

  ipcMain.handle('window:setTitle', (_event, title: string) => {
    const mainWindow = getMainWindow()
    if (mainWindow) mainWindow.setTitle(title)
  })

  ipcMain.handle('window:setTitleBarOverlay', (_event, color: string, symbolColor?: string) => {
    const mainWindow = getMainWindow()
    if (mainWindow && process.platform !== 'darwin') {
      mainWindow.setTitleBarOverlay(symbolColor ? { color, symbolColor } : { color })
    }
  })
}
