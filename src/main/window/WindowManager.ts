// WindowManager: the main window, application menu and tray, and the cleanup when a window
// closes.
import { createDropRecorder, recordDiagnostic } from '../diagnostics/record'
import { serializeError } from '@shared/diagnostics'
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

const windowDrop = createDropRecorder('window:probe')

const resourcesDir = app.isPackaged
  ? process.resourcesPath
  : path.join(__dirname, '../../resources')

// Windows decodes this synchronously during both window creation and show.
const icon = path.join(resourcesDir, isWindows() ? 'icons/256x256.png' : 'icon.png')

export const appIconPath = icon

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let trayBadge = 0

let traySignature = ''
let appQuitting = false

export interface WindowLifecycleHooks {
  hideOnClose(): boolean

  trayItems(badge: number): MenuItemConstructorOptions[] | null
}

let hooks: WindowLifecycleHooks | null = null

export function installWindowLifecycle(next: WindowLifecycleHooks): void {
  hooks = next

  // Every quit closes the window on the way out; those closes must not hide it.
  app.on('before-quit', () => {
    appQuitting = true
  })
}

export { getMainWindow } from './mainWindowRef'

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

export function showAndSend(channel: string, ...args: unknown[]): void {
  const win = showMainWindow()
  const send = (): void => win.webContents.send(channel, ...args)
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send)
  else send()
}

export function showAndRun(action: MenuActionId): void {
  showAndSend('menu:execute', action)
}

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

let spacesMenu: SpacesMenuModel | null = null

export function setSpacesMenu(model: SpacesMenuModel): void {
  if (!isMac()) return
  spacesMenu = model
  setupApplicationMenu()
}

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
        .filter((item) => !item.dynamic)
        .map((item): Electron.MenuItemConstructorOptions =>
          // Edit roles keep the native accelerators and focused-field behavior; without them macOS text
          // fields lose Cmd+C/V/Z entirely.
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

  if (spacesMenu) {
    const go = menuSchema.findIndex((group) => group.label === 'Go')
    schemaMenus.splice(go + 1, 0, spacesNativeMenu(spacesMenu))
  }

  Menu.setApplicationMenu(Menu.buildFromTemplate([macAppMenu, ...schemaMenus]))
}

// Clears the 40px logo button (x=12..52 in the 64px cell) with an 8px gap.
const TRAFFIC_LIGHTS = { x: 60, y: 19 }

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
      if (hooks?.hideOnClose()) {
        event.preventDefault()
        mainWindow?.hide()
        return
      }
    }

    if (!mayClose(mainWindow, false)) {
      event.preventDefault()
      return
    }

    closeAllPopoutWindows()

    // Stop previews first: an attached CDP debugger can keep the main process alive past window
    // close and hang Electron. stopAll()'s work is synchronous in practice, so it finishes before
    // this handler returns.
    getPreviewSessionManager()
      .stopAll()
      .catch((err) => {
        recordDiagnostic({
          level: 'warn',
          tag: 'preview:stop-all',
          msg: 'could not stop preview sessions on window close',
          data: { error: serializeError(err) }
        })
      })

    // Covers every session kind, not only Claude's, so none leaks for the life of the main process.
    agentSessionService.stopAll()

    for (const term of Array.from(ptyRegistry.values())) {
      try {
        term.kill()
      } catch (err) {
        windowDrop('WindowManager.ts:kill', err)
      }
    }
    ptyRegistry.clear()
  })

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
    } catch (err) {
      windowDrop('WindowManager.ts:toString', err)
    }
    return { action: 'deny' }
  })

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const decision = decideWindowNavigation(url, mainWindow?.webContents.getURL() ?? '')
    if (decision === 'allow') return
    event.preventDefault()
    if (decision === 'open-external') void shell.openExternal(new URL(url).toString())
  })

  // Chromium's built-in Ctrl/Cmd+W closes the whole window mid-session and causes a crash dialog,
  // so forward it as a close-tab action.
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

      // Intercepted so the key never reaches Chromium's zoom roles: Electron's default menu on Windows
      // and Linux would zoom the focused webContents without the setting knowing.
      if (isPrimaryModifier(input) && !input.alt) {
        const action = appZoomActionFromCode(input.code)
        if (action) {
          event.preventDefault()
          mainWindow?.webContents.send('menu:execute', action)
        }
      }
    }
  })

  getPreviewSessionManager().attachWindow(mainWindow)

  installAppZoom(mainWindow)
  forwardEditContextMenu(mainWindow.webContents)

  const devUrl = devRendererUrl()
  if (devUrl) {
    mainWindow.loadURL(devUrl)
  } else {
    const indexPath = path.join(__dirname, '../renderer/index.html')
    mainWindow.loadFile(indexPath)

    // A failed load of any other file: URL would leave Chromium's blank error page up for good (a
    // grey window); send the window back to the app.
    mainWindow.webContents.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
      if (!shouldReloadAppAfterFailedLoad(url, code, isMainFrame, indexPath)) return
      recordDiagnostic({
        level: 'warn',
        tag: 'window',
        msg: '{url} failed to load ({description}); reloading the app',
        data: { url: url, description: description }
      })
      void mainWindow?.loadFile(indexPath)
    })
  }
}

/**
 * A template image, so the system tints it and only alpha counts. Use the bare logo mark: the
 * app icon's opaque tile would become a solid blob.
 */
function menuBarIcon(): NativeImage {
  const image = nativeImage.createFromPath(path.join(resourcesDir, 'trayTemplate.png'))
  image.setTemplateImage(true)
  return image
}

/**
 * Linux/Windows tray icon, downscaled from the full-size app icon. Electron 45's Linux
 * StatusNotifier export can crash on oversized images; trays draw at 16–32px, so 64px leaves
 * HiDPI headroom.
 */
function trayIcon(): NativeImage {
  return nativeImage.createFromPath(icon).resize({ width: 64, height: 64, quality: 'best' })
}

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

  // Every settings change lands here, and on Linux each set re-exports the whole menu over D-Bus.
  // Skip it when nothing visible changed; the click handlers read live state, so the old menu
  // still acts correctly.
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
 * Show `count` waiting items on the tray and the app badge (Familiar, D21). Linux trays have no
 * badge, so the tooltip carries it there; 0 clears both.
 */
export function setTrayBadge(count: number): void {
  trayBadge = Math.max(0, count)
  app.setBadgeCount(trayBadge)
  refreshTray()
}
