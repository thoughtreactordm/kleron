// =============================================================================
// WindowManager — BrowserWindow creation, application menu, tray, and the
// window lifecycle (close-time PTY / preview / stream cleanup).
// =============================================================================
// Extracted from src/main/index.ts. Behavior is preserved verbatim; index.ts
// now calls setupApplicationMenu() + createWindow() during app.whenReady and
// reads the active window via getMainWindow().
// =============================================================================

import { isMac, isPrimaryModifier, isWindows } from '@shared/platform'
import { COMMAND_SHORTCUT_MAP } from '@shared/commands'
import { getDefaultShortcut, shortcutToAccelerator } from '@shared/shortcuts'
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
import { isSpacesMenuAction, spacesMenuTitle, type SpacesMenuModel } from '@shared/spacesMenu'
import { ptyRegistry } from '../services/ptyRegistry'
import { agentSessionService } from '../services/AgentSessionService'
import { getPreviewSessionManager } from '../preview/PreviewSessionManager'
import { closeAllPopoutWindows } from './PopoutWindowManager'
import { setMainWindow } from './mainWindowRef'
import { shouldReloadAppAfterFailedLoad } from './failedLoad'
import {
  currentWindowChrome,
  MAIN_TITLEBAR_OVERLAY_HEIGHT,
  markSeeThrough,
  seeThroughWindowOptions,
  titleBarOverlayOptions
} from './windowTheme'
import { installAppZoom } from './appZoom'
import { forwardEditContextMenu } from './editContextMenu'
import { devRendererUrl } from './rendererUrl'
import { decideWindowNavigation } from './permissionPolicy'
import { guardedQuit, mayClose, resetCloseGuard } from './closeGuard'
const resourcesDir = app.isPackaged
  ? process.resourcesPath
  : path.join(__dirname, '../../resources')
// Windows decodes this synchronously during both window creation and show.
const icon = path.join(resourcesDir, isWindows() ? 'icons/256x256.png' : 'icon.png')

/** The app icon, for windows, the tray and OS notifications. */
export const appIconPath = icon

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

export { getMainWindow } from './mainWindowRef'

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

/** Show the window and send it a message, once its renderer has loaded. */
export function showAndSend(channel: string, ...args: unknown[]): void {
  const win = showMainWindow()
  const send = (): void => win.webContents.send(channel, ...args)
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send)
  else send()
}

/** Show the window and run a menu action in it, once its renderer has loaded. */
export function showAndRun(action: MenuActionId): void {
  showAndSend('menu:execute', action)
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

function kbdsToAccelerator(kbds: string[]): string | undefined {
  return shortcutToAccelerator(kbds.join('_'))
}

/** The renderer's Spaces menu (spec-hub H20); null until it first reports one. */
let spacesMenu: SpacesMenuModel | null = null

/**
 * macOS: rebuild the app menu with this Spaces menu. The renderer sends a new
 * model whenever the registry, the attention feed or Hub ↔ space changes.
 */
export function setSpacesMenu(model: SpacesMenuModel): void {
  if (!isMac()) return
  spacesMenu = model
  setupApplicationMenu()
}

/** The native Spaces menu. It can't carry a badge, so the count goes in the title. */
function spacesNativeMenu(model: SpacesMenuModel): MenuItemConstructorOptions {
  return {
    label: spacesMenuTitle(model.count),
    submenu: model.sections.flatMap((section, i): MenuItemConstructorOptions[] => [
      ...(i > 0 ? [{ type: 'separator' as const }] : []),
      // A disabled item as the heading: `type: 'header'` needs macOS 14
      ...(section.label ? [{ label: section.label, enabled: false }] : []),
      ...section.items
        .filter((item) => isSpacesMenuAction(item.action))
        .map((item): MenuItemConstructorOptions => ({
          label: item.suffix ? `${item.label} (${item.suffix})` : item.label,
          ...(item.kind === 'current' ? { type: 'checkbox' as const, checked: true } : {}),
          // A chord has no native accelerator; the renderer still handles it.
          ...(item.shortcut && shortcutToAccelerator(item.shortcut)
            ? { accelerator: shortcutToAccelerator(item.shortcut) }
            : {}),
          click: () => mainWindow?.webContents.send('menu:execute', item.action)
        }))
    ])
  }
}

export function setupApplicationMenu(): void {
  if (!isMac()) return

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
        .map((item): Electron.MenuItemConstructorOptions =>
          // Edit roles keep the native accelerators and focused-field behavior;
          // without them macOS text fields lose Cmd+C/V/Z entirely.
          item.role
            ? { label: item.label, role: item.role }
            : {
                label: item.label,
                accelerator: (() => {
                  const shortcutAction = COMMAND_SHORTCUT_MAP[item.action]
                  if (shortcutAction) {
                    return shortcutToAccelerator(getDefaultShortcut(shortcutAction, 'darwin'))
                  }
                  return item.kbds ? kbdsToAccelerator(item.kbds) : undefined
                })(),
                enabled: !item.disabled,
                click: () => mainWindow?.webContents.send('menu:execute', item.action)
              }
        ),
      ...(i < arr.length - 1
        ? ([{ type: 'separator' }] as Electron.MenuItemConstructorOptions[])
        : [])
    ])
  }))

  // Spaces goes after Go: custom menus on the macOS bar sit between View and Window
  if (spacesMenu) {
    const go = menuSchema.findIndex((group) => group.label === 'Go')
    schemaMenus.splice(go + 1, 0, spacesNativeMenu(spacesMenu))
  }

  Menu.setApplicationMenu(Menu.buildFromTemplate([macAppMenu, ...schemaMenus]))
}

/** Where macOS draws the traffic lights (centred on the 44px / pt-1.5 header's y=25px midline). */
const TRAFFIC_LIGHTS = { x: 52, y: 19 }

/** `hidden` loads the app without showing it: a login start (D10). */
export function createWindow(opts: { hidden?: boolean } = {}): void {
  resetCloseGuard()
  const chrome = currentWindowChrome()
  const seeThrough = seeThroughWindowOptions()
  const isSeeThrough = Boolean(seeThrough.backgroundColor)
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    show: false,
    title: 'Kleron',
    backgroundColor: chrome.background,
    titleBarStyle: 'hidden',
    titleBarOverlay: titleBarOverlayOptions(
      chrome,
      MAIN_TITLEBAR_OVERLAY_HEIGHT,
      process.env,
      process.platform,
      isSeeThrough
    ),
    // H20: the lights sit to the right of the logo (TopMenu's 36px button at
    // px-2), centred in the 35px header, so the logo keeps the corner at 26px.
    ...(isMac() ? { trafficLightPosition: TRAFFIC_LIGHTS } : {}),
    autoHideMenuBar: true,
    ...(!isMac() ? { icon } : {}),
    ...seeThrough,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  setMainWindow(mainWindow)
  markSeeThrough(mainWindow, seeThrough)

  mainWindow.on('ready-to-show', () => {
    if (!isMac()) {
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
      .catch((err) => {
        console.warn('[preview:stop-all] could not stop preview sessions on window close', err)
      })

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

  // Permission grants (mic for dictation, clipboard write for copy buttons) are
  // installed once on the default session by webContentsPolicy.ts, scoped to
  // this window and popouts on the renderer origin (WS33-8).

  mainWindow.webContents.setWindowOpenHandler((details) => {
    try {
      const parsed = new URL(details.url)
      if (
        parsed.protocol === 'http:' ||
        parsed.protocol === 'https:' ||
        parsed.protocol === 'mailto:'
      ) {
        shell.openExternal(parsed.toString())
      }
    } catch {
      // Malformed URL — ignore
    }
    return { action: 'deny' }
  })

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const decision = decideWindowNavigation(url, mainWindow?.webContents.getURL() ?? '')
    if (decision === 'allow') return
    event.preventDefault()
    if (decision === 'open-external') void shell.openExternal(new URL(url).toString())
  })

  // Intercept Ctrl+W / Cmd+W before Chromium's built-in "close window" behavior fires.
  // Without this, pressing it hard-closes the BrowserWindow mid-PTY-session,
  // causing a crash dialog. Instead we forward it to the renderer as a close-tab action.
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown') {
      const hasOnlyPrimary =
        isPrimaryModifier(input) &&
        !(isMac() ? input.control : input.meta) &&
        !input.alt &&
        !input.shift
      if (input.key.toLowerCase() === 'w' && hasOnlyPrimary) {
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
      if (isPrimaryModifier(input) && !input.alt) {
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
 * Only alpha counts, so it is the bare logo mark (rendered from Logo.vue's SVG),
 * not the app icon, whose opaque tile would turn into a solid blob. Electron
 * picks up the @2x sibling automatically.
 */
function menuBarIcon(): NativeImage {
  const image = nativeImage.createFromPath(path.join(resourcesDir, 'trayTemplate.png'))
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
  const mac = isMac()
  if (mac && !familiarItems) {
    tray?.destroy()
    tray = null
    return
  }
  if (!tray || tray.isDestroyed()) {
    tray = new Tray(mac ? menuBarIcon() : trayIcon())
    traySignature = ''
    if (!mac) tray.on('double-click', () => showMainWindow())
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
  const shape = (items: MenuItemConstructorOptions[]): unknown[] =>
    items.map(({ label, type, enabled, submenu }) => [
      label,
      type,
      enabled,
      Array.isArray(submenu) ? shape(submenu) : null
    ])
  const signature = JSON.stringify([tooltip, shape(template)])
  if (signature === traySignature) return
  traySignature = signature
  tray.setToolTip(tooltip)
  if (mac) tray.setTitle(trayBadge > 0 ? String(trayBadge) : '')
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
