// =============================================================================
// Window / platform IPC — window:setTitle, window:setTitleBarOverlay, the
// platform:windowsBuild sync query, and the ping test handler.
// =============================================================================
// Extracted verbatim from src/main/index.ts. Channel strings, the synchronous
// returnValue contract for platform:windowsBuild, and the darwin guard on the
// title-bar overlay are preserved exactly.
// =============================================================================

import { BrowserWindow, clipboard, ipcMain, nativeTheme, shell } from 'electron'
import os from 'os'
import { getMainWindow } from '../window/WindowManager'
import { getPopoutWindows } from '../window/PopoutWindowManager'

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
    if (process.platform === 'darwin') return
    const overlay = symbolColor ? { color, symbolColor } : { color }
    const targets: BrowserWindow[] = []
    const main = getMainWindow()
    if (main) targets.push(main)
    for (const [, entry] of getPopoutWindows()) {
      if (!entry.win.isDestroyed()) targets.push(entry.win)
    }
    for (const win of targets) {
      win.setTitleBarOverlay(overlay)
    }
  })

  ipcMain.handle('window:setNativeColorMode', (_event, mode: 'system' | 'light' | 'dark') => {
    nativeTheme.themeSource = mode
  })

  ipcMain.handle('shell:openExternal', async (_event, url: string) => {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('Only HTTP(S) links can be opened')
    }
    await shell.openExternal(parsed.toString())
  })

  // clipboard.writeText() returns void, so read the value back and report
  // whether the OS actually took it — a Wayland compositor can refuse a write
  // from an unfocused surface without raising. Renderers show a "copied"
  // affirmation off this boolean, so a silent failure must not read as success.
  // Windows stores text as CRLF, so compare on normalized line endings.
  ipcMain.handle('clipboard:writeText', (_event, text: string): boolean => {
    clipboard.writeText(text)
    const normalize = (s: string): string => s.replace(/\r\n/g, '\n')
    return normalize(clipboard.readText()) === normalize(text)
  })

  ipcMain.handle('clipboard:readText', () => {
    return clipboard.readText()
  })
}
