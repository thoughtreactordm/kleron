import { isMac, isPrimaryModifier } from '@shared/platform'
import { BrowserWindow, shell } from 'electron'
import path from 'path'
import type { PopoutBounds, PopoutDispatch, PopoutPanelParams } from '@shared/popout'
import { getMainWindow } from './mainWindowRef'
import { settingsService } from '../services/SettingsService'
import {
  currentWindowChrome,
  markSeeThrough,
  POPOUT_TITLEBAR_OVERLAY_HEIGHT,
  seeThroughWindowOptions,
  titleBarOverlayOptions
} from './windowTheme'
import { installAppZoom } from './appZoom'
import { forwardEditContextMenu } from './editContextMenu'
import { devRendererUrl } from './rendererUrl'
import { decideWindowNavigation } from './permissionPolicy'
import { handleIpc } from '../ipc/typedIpc'

interface PopoutEntry {
  win: BrowserWindow
  params?: PopoutPanelParams
}

const popoutWindows = new Map<string, PopoutEntry>()

export function getPopoutWindows(): Map<string, PopoutEntry> {
  return popoutWindows
}

export function getPopoutWindow(panelId: string): BrowserWindow | undefined {
  return popoutWindows.get(panelId)?.win
}

function getSavedBounds(panelId: string): PopoutBounds | undefined {
  const all = settingsService.get('layout.popoutBounds') as Record<string, PopoutBounds> | undefined
  return all?.[panelId]
}

function saveBounds(panelId: string, bounds: PopoutBounds): void {
  const all =
    (settingsService.get('layout.popoutBounds') as Record<string, PopoutBounds> | undefined) ?? {}
  all[panelId] = bounds
  settingsService.set('layout.popoutBounds' as never, all as never)
}

export function createPopoutWindow(
  panelId: string,
  bounds?: Partial<PopoutBounds>,
  params?: PopoutPanelParams
): BrowserWindow | null {
  if (popoutWindows.has(panelId)) {
    const existing = popoutWindows.get(panelId)!
    existing.win.focus()
    return existing.win
  }

  const saved = getSavedBounds(panelId)
  const mainWindow = getMainWindow()
  const mainBounds = mainWindow?.getBounds()

  const width = bounds?.width ?? saved?.width ?? 800
  const height = bounds?.height ?? saved?.height ?? 600
  const x = bounds?.x ?? saved?.x ?? (mainBounds ? mainBounds.x + mainBounds.width + 16 : undefined)
  const y = bounds?.y ?? saved?.y ?? mainBounds?.y

  const chrome = currentWindowChrome()
  const seeThrough = seeThroughWindowOptions()
  const isSeeThrough = Boolean(seeThrough.backgroundColor)
  const win = new BrowserWindow({
    width,
    height,
    x,
    y,
    frame: false,
    backgroundColor: chrome.background,
    titleBarStyle: 'hidden',
    titleBarOverlay: titleBarOverlayOptions(
      chrome,
      POPOUT_TITLEBAR_OVERLAY_HEIGHT,
      process.env,
      process.platform,
      isSeeThrough
    ),
    ...seeThrough,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  markSeeThrough(win, seeThrough)

  win.webContents.setWindowOpenHandler((details) => {
    try {
      const parsed = new URL(details.url)
      if (
        parsed.protocol === 'http:' ||
        parsed.protocol === 'https:' ||
        parsed.protocol === 'mailto:'
      ) {
        void shell.openExternal(parsed.toString())
      }
    } catch {
      // Malformed URL — ignore
    }
    return { action: 'deny' }
  })

  win.webContents.on('will-navigate', (event, url) => {
    const decision = decideWindowNavigation(url, win.webContents.getURL())
    if (decision === 'allow') return
    event.preventDefault()
    if (decision === 'open-external') void shell.openExternal(new URL(url).toString())
  })

  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    if (input.key === 'F12') {
      win.webContents.toggleDevTools()
    }
    const hasOnlyPrimary =
      isPrimaryModifier(input) &&
      !(isMac() ? input.control : input.meta) &&
      !input.alt &&
      !input.shift
    if (input.key.toLowerCase() === 'w' && hasOnlyPrimary) {
      event.preventDefault()
      dockBackPopout(panelId)
    }
  })

  let boundsTimer: ReturnType<typeof setTimeout> | null = null
  const persistBounds = (): void => {
    if (boundsTimer) clearTimeout(boundsTimer)
    boundsTimer = setTimeout(() => {
      if (win.isDestroyed()) return
      const rect = win.getBounds()
      try {
        saveBounds(panelId, rect)
      } catch (err) {
        console.warn('[popout] could not save the window position', err)
      }
    }, 500)
  }
  win.on('resize', persistBounds)
  win.on('move', persistBounds)

  popoutWindows.set(panelId, { win, params })

  win.on('closed', () => {
    if (boundsTimer) clearTimeout(boundsTimer)
    popoutWindows.delete(panelId)
    const main = getMainWindow()
    if (main && !main.isDestroyed()) {
      main.webContents.send('popout:closed', panelId)
    }
  })

  const query = `?popout=${encodeURIComponent(panelId)}`
  installAppZoom(win)
  forwardEditContextMenu(win.webContents)
  const devUrl = devRendererUrl()
  if (devUrl) {
    win.loadURL(`${devUrl}${query}`)
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'), {
      search: query.slice(1)
    })
  }

  return win
}

function dockBackPopout(panelId: string): void {
  const entry = popoutWindows.get(panelId)
  const params = entry?.params
  if (entry?.win && !entry.win.isDestroyed()) {
    entry.win.close()
  }
  popoutWindows.delete(panelId)
  const main = getMainWindow()
  if (main && !main.isDestroyed()) {
    main.webContents.send('popout:dockBack', panelId, params)
  }
}

export function closePopoutWindow(panelId: string): void {
  const entry = popoutWindows.get(panelId)
  if (entry?.win && !entry.win.isDestroyed()) {
    entry.win.close()
  }
  popoutWindows.delete(panelId)
}

export function closeAllPopoutWindows(): void {
  for (const [id, entry] of popoutWindows) {
    if (!entry.win.isDestroyed()) entry.win.close()
    popoutWindows.delete(id)
  }
}

export function registerPopoutHandlers(): void {
  handleIpc(
    'popout:create',
    (_event, panelId: string, bounds?: Partial<PopoutBounds>, params?: PopoutPanelParams) => {
      const win = createPopoutWindow(panelId, bounds, params)
      return win ? { panelId } : null
    }
  )

  handleIpc('popout:close', (_event, panelId: string) => {
    closePopoutWindow(panelId)
  })

  handleIpc('popout:dockBack', (_event, panelId: string) => {
    dockBackPopout(panelId)
  })

  handleIpc('popout:getParams', (_event, panelId: string) => {
    return popoutWindows.get(panelId)?.params ?? null
  })

  handleIpc('popout:list', () => {
    return Array.from(popoutWindows.keys())
  })

  handleIpc('popout:closeAll', () => {
    closeAllPopoutWindows()
  })

  // A pop-out's command palette forwards actions it can't run locally (they need
  // the dock or a panel the pop-out doesn't host) to the main window, which runs
  // them in its fully-wired context. Surface the main window so the result of an
  // action fired from a satellite window is actually visible.
  handleIpc('popout:dispatch', (_event, payload: PopoutDispatch) => {
    const main = getMainWindow()
    if (!main || main.isDestroyed()) return
    main.webContents.send('popout:dispatch', payload)
    // Pinning context from a pop-out shouldn't yank focus away from the window
    // the user is picking items in (e.g. pinning several cards or files).
    if (payload.kind !== 'pin-context-card' && payload.kind !== 'patch-context-card-metadata') {
      if (main.isMinimized()) main.restore()
      main.focus()
    }
  })
}
