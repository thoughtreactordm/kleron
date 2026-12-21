// =============================================================================
// Window / platform IPC — window:setTitle, window:setTitleBarOverlay, the
// platform:windowsBuild sync query, and the ping test handler.
// =============================================================================
// Extracted verbatim from src/main/index.ts. Channel strings, the synchronous
// returnValue contract for platform:windowsBuild, and the darwin guard on the
// title-bar overlay are preserved exactly.
// =============================================================================

import { isWindows } from '@shared/platform'
import { app, BrowserWindow, clipboard, nativeTheme, shell } from 'electron'
import os from 'os'
import path from 'path'
import type { EditCommand } from '@shared/contextMenu'
import { getMainWindow, setSpacesMenu } from '../window/WindowManager'
import {
  detectGlassBackingSupport,
  isWindowSeeThrough,
  supportsDynamicTitleBarOverlay
} from '../window/windowTheme'
import type { SpacesMenuModel } from '@shared/spacesMenu'
import { getPopoutWindows } from '../window/PopoutWindowManager'
import { handleIpc, handleSyncIpc, onIpcMessage } from './typedIpc'

export function registerWindowHandlers(): void {
  // macOS native Spaces menu (spec-hub H20): only the main window's menu bar shows it
  onIpcMessage('menu:set-spaces', (event, model: SpacesMenuModel) => {
    if (event.sender !== getMainWindow()?.webContents) return
    setSpacesMenu(model)
  })

  handleSyncIpc('platform:windowsBuild', () =>
    isWindows() ? Number(os.release().split('.').pop()) || 0 : 0
  )

  handleSyncIpc('window:glassBacking', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    return {
      seeThrough: win ? isWindowSeeThrough(win) : false,
      support: detectGlassBackingSupport()
    }
  })

  // The user's own directories (WS31-9): the renderer expands home-relative
  // chat paths (`~/…`, `%APPDATA%\…`) before asking main to read anything;
  // main's outside-workspace refusal still decides whether it may open.
  handleIpc('platform:userDirs', () => {
    const home = app.getPath('home')
    const appData = app.getPath('appData')
    return {
      home,
      appData,
      localAppData:
        process.env.LOCALAPPDATA ?? (isWindows() ? path.join(home, 'AppData', 'Local') : appData)
    }
  })

  handleIpc('window:setTitle', (_event, title: string) => {
    const mainWindow = getMainWindow()
    if (mainWindow) mainWindow.setTitle(title)
  })

  handleIpc('window:setTitleBarOverlay', (_event, color: string, symbolColor?: string) => {
    if (!supportsDynamicTitleBarOverlay()) return
    const targets: BrowserWindow[] = []
    const main = getMainWindow()
    if (main) targets.push(main)
    for (const [, entry] of getPopoutWindows()) {
      if (!entry.win.isDestroyed()) targets.push(entry.win)
    }
    for (const win of targets) {
      const overlayColor = isWindowSeeThrough(win) ? '#00000000' : color
      win.setTitleBarOverlay(
        symbolColor ? { color: overlayColor, symbolColor } : { color: overlayColor }
      )
    }
  })

  handleIpc('window:setNativeColorMode', (_event, mode: 'system' | 'light' | 'dark') => {
    nativeTheme.themeSource = mode
  })

  handleIpc('shell:openExternal', async (_event, url: string) => {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('Only HTTP(S) links can be opened')
    }
    await shell.openExternal(parsed.toString())
  })

  // Electron 44+ made the clipboard async. A resolved writeText() still isn't
  // proof the OS took the text — a Wayland compositor can refuse a write from
  // an unfocused surface without raising — so read the value back and report
  // that. Renderers show a "copied" affirmation off this boolean, so a silent
  // failure must not read as success. Windows stores text as CRLF, so compare
  // on normalized line endings.
  handleIpc('clipboard:writeText', async (_event, text: string): Promise<boolean> => {
    try {
      await clipboard.writeText(text)
    } catch {
      // surfaced: returns false and the renderer shows the copy as failed
      return false
    }
    const normalize = (s: string): string => s.replace(/\r\n/g, '\n')
    return normalize(await clipboard.readText()) === normalize(text)
  })

  handleIpc('clipboard:readText', () => clipboard.readText())

  // Edit actions from the context menu (WS12-1) and the top Edit menu (WS12-2).
  // The renderer puts focus + selection back on the target element first, so
  // these run as ordinary Chromium edit commands against the sender's focused
  // frame.
  const editCommands = new Set<EditCommand>(['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll'])
  handleIpc('contextMenu:edit', (event, command: EditCommand) => {
    if (editCommands.has(command)) event.sender[command]()
  })

  handleIpc('contextMenu:replaceMisspelling', (event, word: string) => {
    event.sender.replaceMisspelling(word)
  })

  handleIpc('contextMenu:addToDictionary', (event, word: string) => {
    event.sender.session.addWordToSpellCheckerDictionary(word)
  })
}
