// =============================================================================
// WindowManager — BrowserWindow creation, application menu, tray, and the
// window lifecycle (close-time PTY / preview / stream cleanup).
// =============================================================================
// Extracted from src/main/index.ts. Behavior is preserved verbatim; index.ts
// now calls setupApplicationMenu() + createWindow() during app.whenReady and
// reads the active window via getMainWindow().
// =============================================================================

import {
  app,
  shell,
  BrowserWindow,
  Menu,
  Tray,
  nativeImage,
  type MenuItemConstructorOptions,
  type NativeImage
} from 'electron'
import path from 'path'
import { menuSchema, type MenuActionId } from '@shared/menuSchema'
import { ptyRegistry } from '../services/ptyRegistry'
import { agentSessionService } from '../services/AgentSessionService'
import { getPreviewSessionManager } from '../preview/PreviewSessionManager'
import { closeAllPopoutWindows } from './PopoutWindowManager'
import { shouldReloadAppAfterFailedLoad } from './failedLoad'
import { currentWindowChrome, titleBarOverlayOptions } from './windowTheme'
import { installAppZoom } from './appZoom'
import { forwardEditContextMenu } from './editContextMenu'
import { devRendererUrl } from './rendererUrl'
import { guardedQuit, mayClose, resetCloseGuard } from './closeGuard'
const icon = app.isPackaged
  ? path.join(process.resourcesPath, 'icon.png')
  : path.join(__dirname, '../../resources/icon.png')

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let trayBadge = 0
/** What the tray last showed, so refreshTray skips identical rebuilds. */
let traySignature = ''
let appQuitting = false

/** What Familiar adds to the window lifecycle (spec-familiar D10, §5.9). */
export interface WindowLifecycleHooks {
  /** Closing the window hides it to the tray instead. */
  hideOnClose(): boolean
  /** Closing the window would quit the app, and the quit prompt has something to ask. */
  askBeforeQuit(): boolean
  /** Familiar's tray items while it's on, else null. `badge` is the waiting count. */
  trayItems(badge: number): MenuItemConstructorOptions[] | null
}

let hooks: WindowLifecycleHooks | null = null

/** Install the hooks once, before the window is created. */
export function installWindowLifecycle(next: WindowLifecycleHooks): void {
  hooks = next
  // Every quit closes the window on the way out; those closes must not hide it.
  app.on('before-quit', () => {
    appQuitting = true
  })
}

export function getMainWindow(): BrowserWindow | null {
  return mainWindow
}

/** Bring the main window up, creating it if there is none. */
export function showMainWindow(): BrowserWindow {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    return mainWindow!
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
  return mainWindow
}

/** Show the window and run a menu action in it, once its renderer has loaded. */
export function showAndRun(action: MenuActionId): void {
  const win = showMainWindow()
  const send = (): void => win.webContents.send('menu:execute', action)
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send)
  else send()
}

function isHttpExternalNavigation(targetUrl: string, currentUrl: string): boolean {
  try {
    const target = new URL(targetUrl)
    if (target.protocol !== 'http:' && target.protocol !== 'https:') return false

    // In dev the renderer itself is served over http(s); keep same-origin
    // navigations inside Electron and delegate everything else to the OS.
    const current = currentUrl ? new URL(currentUrl) : null
    return !current || target.origin !== current.origin
  } catch {
    return false
  }
}

/** Physical-key match for the browser-conventional zoom keys (incl. numpad). */
function appZoomActionFromCode(code: string): MenuActionId | null {
  switch (code) {
    case 'Equal':
    case 'NumpadAdd':
      return 'view:zoomIn'
    case 'Minus':
    case 'NumpadSubtract':
      return 'view:zoomOut'
    case 'Digit0':
    case 'Numpad0':
      return 'view:zoomReset'
    default:
      return null
  }
}

function kbdsToAccelerator(kbds: string[]): string {
  return kbds
    .map((k) => {
      if (k === 'ctrl') return 'CommandOrControl'
      if (k === 'shift') return 'Shift'
      if (k === 'alt') return 'Alt'
      if (k === 'arrowup') return 'Up'
      if (k === 'arrowdown') return 'Down'
      return k.length === 1 ? k.toUpperCase() : k
    })
    .join('+')
}

export function setupApplicationMenu(): void {
  if (process.platform !== 'darwin') return

  const macAppMenu: Electron.MenuItemConstructorOptions = {
    label: app.name,
    submenu: [
      { role: 'about' },
      { type: 'separator' },
      { role: 'services' },
      { type: 'separator' },
      { role: 'hide' },
      { role: 'hideOthers' },
      { role: 'unhide' },
      { type: 'separator' },
      // Not `role: 'quit'`: Quit goes through the close guard so unapplied chat
      // changes get a prompt first (WS24-13).
      {
        label: `Quit ${app.name}`,
        accelerator: 'Command+Q',
        click: () => guardedQuit(mainWindow)
      }
    ]
  }

  const schemaMenus: Electron.MenuItemConstructorOptions[] = menuSchema.map((group) => ({
    label: group.label,
    submenu: group.sections.flatMap((section, i, arr) => [
      ...section
        .filter((item) => !item.dynamic) // skip items that need renderer runtime state
        .map(
          (item): Electron.MenuItemConstructorOptions =>
            // Edit roles keep the native accelerators and focused-field behavior;
            // without them macOS text fields lose Cmd+C/V/Z entirely.
            item.role
              ? { label: item.label, role: item.role }
              : {
                  label: item.label,
                  accelerator: item.kbds ? kbdsToAccelerator(item.kbds) : undefined,
                  enabled: !item.disabled,
                  click: () => mainWindow?.webContents.send('menu:execute', item.action)
                }
        ),
      ...(i < arr.length - 1
        ? ([{ type: 'separator' }] as Electron.MenuItemConstructorOptions[])
        : [])
    ])
  }))

  Menu.setApplicationMenu(Menu.buildFromTemplate([macAppMenu, ...schemaMenus]))
}

/** `hidden` loads the app without showing it: a login start (D10). */
export function createWindow(opts: { hidden?: boolean } = {}): void {
  resetCloseGuard()
  const chrome = currentWindowChrome()
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    show: false,
    title: 'Kleron',
    backgroundColor: chrome.background,
    titleBarStyle: 'hidden',
    // titleBarOverlay is Windows/Linux only — macOS uses traffic lights via titleBarStyle
    ...(process.platform !== 'darwin' && { titleBarOverlay: titleBarOverlayOptions(chrome) }),
    autoHideMenuBar: true,
    ...(process.platform !== 'darwin' ? { icon } : {}),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    if (process.platform !== 'darwin') {
      mainWindow?.setIcon(nativeImage.createFromPath(icon))
    }
    if (!opts.hidden) mainWindow?.show()
  })

  mainWindow.on('close', (event) => {
    if (!appQuitting) {
      // Familiar on: the window goes to the tray and the app keeps running.
      if (hooks?.hideOnClose()) {
        event.preventDefault()
        mainWindow?.hide()
        return
      }
      // Off macOS, closing the window quits; let the quit prompt ask first.
      if (process.platform !== 'darwin' && hooks?.askBeforeQuit()) {
        event.preventDefault()
        guardedQuit(mainWindow)
        return
      }
    }

    // Unapplied chat worktree changes get a prompt first (WS24-13). The close
    // resumes once the renderer answers.
    if (!mayClose(mainWindow, false)) {
      event.preventDefault()
      return
    }

    // Close all popout windows before tearing down the main window
    closeAllPopoutWindows()

    // Stop all preview sessions FIRST. disposeView follows the strict
    // detach → removeChildView → close ordering from WS-A §Lifecycle
    // invariants. An attached CDP debugger can keep the main process alive
    // past window close, causing Electron to hang — stopAll() ensures every
    // session's debugger is detached and its WebContentsView is closed.
    // stopAll() is async but all its operations are synchronous in practice,
    // so the cleanup completes inline before the handler returns.
    getPreviewSessionManager()
      .stopAll()
      .catch(() => {})

    // Superset of claudeStreamSessionService.stopAll() — also stops
    // codex/cursor/http-agentic/antigravity sessions instead of leaking them
    // for the main process's life (finished turns are dropped when they end;
    // stopAll does not itself clear the journal).
    agentSessionService.stopAll()

    for (const term of Array.from(ptyRegistry.values())) {
      try {
        term.kill()
      } catch {
        // already dead — ignore
      }
    }
    ptyRegistry.clear()
  })

  // Allow microphone access for the app's own dictation (speech-to-text) plus
  // sanitized clipboard writes; deny everything else by default. getUserMedia
  // triggers both a request and a synchronous check, so both handlers must
  // approve 'media' or it is blocked.
  //
  // 'clipboard-sanitized-write' is what Chromium checks for
  // navigator.clipboard.writeText(). Denying it is what made copy buttons fail
  // silently. It only enables the fallback tier in utils/clipboard.ts — the
  // primary path is the main-process clipboard over IPC, which needs no
  // permission at all. Clipboard *reads* deliberately stay denied: terminal
  // paste goes through that same IPC bridge, so no web content needs to read
  // the user's clipboard. Only the names in Electron's permission union are
  // ever passed here ('microphone'/'audioCapture'/'clipboard-write' are not
  // among them — 'media' covers the mic).
  const isAllowedPermission = (permission: string): boolean =>
    permission === 'media' || permission === 'clipboard-sanitized-write'
  mainWindow.webContents.session.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(isAllowedPermission(permission))
  })
  mainWindow.webContents.session.setPermissionCheckHandler((_wc, permission) =>
    isAllowedPermission(permission)
  )

  mainWindow.webContents.setWindowOpenHandler((details) => {
    try {
      const parsed = new URL(details.url)
      if (
        parsed.protocol === 'http:' ||
        parsed.protocol === 'https:' ||
        parsed.protocol === 'mailto:'
      ) {
        shell.openExternal(details.url)
      }
    } catch {
      // Malformed URL — ignore
    }
    return { action: 'deny' }
  })

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isHttpExternalNavigation(url, mainWindow?.webContents.getURL() ?? '')) return
    event.preventDefault()
    void shell.openExternal(url)
  })

  // Intercept Ctrl+W before Chromium's built-in "close window" behavior fires.
  // Without this, pressing Ctrl+W hard-closes the BrowserWindow mid-PTY-session,
  // causing a crash dialog. Instead we forward it to the renderer as a close-tab action.
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown') {
      if (input.key.toLowerCase() === 'w' && input.control && !input.alt && !input.meta) {
        event.preventDefault()
        mainWindow?.webContents.send('shortcut:close-tab')
      }

      if (input.key === 'F12') {
        mainWindow?.webContents.toggleDevTools()
      }

      // Ctrl/Cmd + = / - / 0 → app UI zoom (appearance.uiScale), dispatched as
      // View-menu actions. Intercepted here so the key never reaches Chromium's
      // zoom roles: without an explicit menu Electron installs a default one on
      // Windows/Linux whose Zoom In/Out act on the focused webContents, moving
      // the page zoom without the setting knowing (appZoom.ts snaps it back).
      const primaryMod = process.platform === 'darwin' ? input.meta : input.control
      if (primaryMod && !input.alt) {
        const action = appZoomActionFromCode(input.code)
        if (action) {
          event.preventDefault()
          mainWindow?.webContents.send('menu:execute', action)
        }
      }
    }
  })

  // Embedded preview WebContentsViews mount into this window's contentView
  // tree, including a window recreated after the first one was destroyed.
  getPreviewSessionManager().attachWindow(mainWindow)

  // UI scale is the window's Chromium page zoom, held at `appearance.uiScale`.
  installAppZoom(mainWindow)
  forwardEditContextMenu(mainWindow.webContents)

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  const devUrl = devRendererUrl()
  if (devUrl) {
    mainWindow.loadURL(devUrl)
  } else {
    const indexPath = path.join(__dirname, '../renderer/index.html')
    mainWindow.loadFile(indexPath)
    // A failed load of any other file: URL would leave Chromium's blank error
    // page up for good (a grey window); send the window back to the app.
    mainWindow.webContents.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
      if (!shouldReloadAppAfterFailedLoad(url, code, isMainFrame, indexPath)) return
      console.warn(`[window] ${url} failed to load (${description}); reloading the app`)
      void mainWindow?.loadFile(indexPath)
    })
  }
}

/**
 * macOS menu bar icon: a template image, so the system tints it for the bar.
 * Only its alpha counts, which turns the app icon into a silhouette.
 */
function menuBarIcon(): NativeImage {
  const source = nativeImage.createFromPath(icon)
  const image = source.resize({ width: 18, height: 18, quality: 'best' })
  image.addRepresentation({
    scaleFactor: 2,
    buffer: source.resize({ width: 36, height: 36, quality: 'best' }).toPNG()
  })
  image.setTemplateImage(true)
  return image
}

/**
 * Linux/Windows tray icon, downscaled from the full-size app icon. Electron 45's
 * Linux StatusNotifier export hard-crashes the main process (SIGILL) on the
 * 3757px source; trays draw at 16–32px, so 64px leaves HiDPI headroom.
 */
function trayIcon(): NativeImage {
  return nativeImage.createFromPath(icon).resize({ width: 64, height: 64, quality: 'best' })
}

/**
 * Create, rebuild or remove the tray. Linux and Windows always have one; macOS
 * gets a menu bar item only while Familiar is on (§13 Q4), and keeps its Dock
 * icon. Call it again whenever Familiar's state changes.
 */
export function refreshTray(): void {
  const familiarItems = hooks?.trayItems(trayBadge) ?? null
  const isMac = process.platform === 'darwin'
  if (isMac && !familiarItems) {
    tray?.destroy()
    tray = null
    return
  }
  if (!tray || tray.isDestroyed()) {
    tray = new Tray(isMac ? menuBarIcon() : trayIcon())
    traySignature = ''
    if (!isMac) tray.on('double-click', () => showMainWindow())
  }
  const tooltip = trayBadge > 0 ? `Kleron: ${trayBadge} waiting for you` : 'Kleron'
  const template: MenuItemConstructorOptions[] = [
    ...(familiarItems ? [...familiarItems, { type: 'separator' as const }] : []),
    { label: 'Show Kleron', click: () => showMainWindow() },
    { type: 'separator' },
    { label: 'Quit', click: () => guardedQuit(mainWindow) }
  ]
  // Every settings change lands here, and on Linux each set re-exports the whole
  // menu over D-Bus. Skip it when nothing visible changed; the click handlers
  // read live state, so the old menu still acts correctly.
  const signature = JSON.stringify([
    tooltip,
    template.map(({ label, type, enabled }) => [label, type, enabled])
  ])
  if (signature === traySignature) return
  traySignature = signature
  tray.setToolTip(tooltip)
  if (isMac) tray.setTitle(trayBadge > 0 ? String(trayBadge) : '')
  tray.setContextMenu(Menu.buildFromTemplate(template))
}

/**
 * Show `count` waiting items on the tray and the app badge (Familiar, D21).
 * Linux trays have no badge, so the tooltip carries it there; 0 clears both.
 */
export function setTrayBadge(count: number): void {
  trayBadge = Math.max(0, count)
  app.setBadgeCount(trayBadge)
  refreshTray()
}
