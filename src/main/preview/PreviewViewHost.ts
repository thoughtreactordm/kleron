// Owns each preview session's embedded WebContentsViews. Teardown must detach, call
// removeChildView, then close, in that order.
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { createDropRecorder, recordDiagnostic } from '../diagnostics/record'
import { serializeError } from '@shared/diagnostics'
import { isMac, isPrimaryModifier } from '@shared/platform'
import { BrowserWindow, WebContentsView } from 'electron'
import { getDiagnosticsLog } from '../diagnostics/mainDiagnostics'
import { currentWindowChrome } from '../window/windowTheme'
import { clampPreviewZoom, isFixedViewport, stepPreviewZoom } from '@shared/preview/preview'
import { STOP_ANNOTATING_SCRIPT } from './annotationController'
import { captureRetentionScreenshot } from './previewRetention'
import {
  CACHE_DOMAIN_OWNER,
  PREVIEW_NAV_TIMEOUT_MS,
  buildDeviceMetricsOverrideParams,
  fallbackTabTitle,
  getActiveTab,
  syncRecordFromTabs,
  type DebuggerAttachedEvent,
  type InternalBrowserTab,
  type InternalPreviewSessionRecord,
  type PreviewSessionEvents
} from './previewSessionRecord'

const previewDrop = createDropRecorder('preview:drop', 'preview best-effort step failed')

type Bounds = { x: number; y: number; width: number; height: number }

export interface MountTabOptions {
  /** Whether the mounted tab is the session's active tab (default true). */
  activate?: boolean
  /** Restore a previously captured scroll position after load. */
  restoreScrollY?: number
  /** Keep an existing `tab.viewportOverride` across a fresh view mount (wake / restore). */
  preserveViewportOverride?: boolean
}

export interface DisposeTabOptions {
  /**
   * True when tearing down the active surface (clears `record.view`, resets `debuggerAttached`,
   * emits `session:view-disposed`). False for inactive or background hibernation and for closing a
   * non-active tab, so InsightsBridge and PickerController are not disrupted.
   */
  emitViewDisposed: boolean
}

/**
 * Browser-conventional zoom keys, matched on the physical key (`input.code`)
 * so macOS Option-modified characters (Option+= → "≠") and numpad keys resolve
 * the same way as the main-row keys.
 */
function zoomKeyFromCode(code: string): 'in' | 'out' | 'reset' | null {
  switch (code) {
    case 'Equal':
    case 'NumpadAdd':
      return 'in'
    case 'Minus':
    case 'NumpadSubtract':
      return 'out'
    case 'Digit0':
    case 'Numpad0':
      return 'reset'
    default:
      return null
  }
}

const RENDER_CRASH_LIMIT = 3
const RENDER_CRASH_WINDOW_MS = 30_000

/** Chromium's net::ERR_CONNECTION_REFUSED: nothing is listening at the address. */
const ERR_CONNECTION_REFUSED = -102

/** Cap on each CDP domain enable while arming a debugger; the mount must not hang on one. */
const ARM_ENABLE_TIMEOUT_MS = 3_000
/** Cap on scrollY capture before hibernation or tab switch. */
const SCROLL_CAPTURE_TIMEOUT_MS = 300

/** Chromium's net::ERR_ABORTED: the load was replaced by another navigation. */
const ERR_ABORTED = -3

function isAbortedLoad(err: unknown): boolean {
  const e = err as { errno?: number; code?: string; message?: string }
  return e?.errno === ERR_ABORTED || e?.code === 'ERR_ABORTED'
}

export function isHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * After an aborted first load, wait for the navigation that replaced it. Resolves when it finishes
 * or after `timeoutMs` (a slow page is still a page). Rejects, in `loadURL`'s wording, on a
 * main-frame failure or if the webContents is destroyed mid-load.
 */
function waitForReplacementLoad(
  wc: WebContentsView['webContents'],
  timeoutMs: number
): Promise<void> {
  if (wc.isDestroyed()) return Promise.reject(new Error('webContents destroyed during load'))
  if (!wc.isLoading()) return Promise.resolve()
  return new Promise((resolve, reject) => {
    let settled = false
    const done = (err?: Error): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (!wc.isDestroyed()) {
        wc.off('did-finish-load', onFinish)
        wc.off('did-fail-load', onFail)
        wc.off('destroyed', onDestroyed)
      }
      if (err) reject(err)
      else resolve()
    }
    const onFinish = (): void => done()
    const onDestroyed = (): void => done(new Error('webContents destroyed during load'))
    const onFail = (
      _event: unknown,
      errorCode: number,
      errorDescription: string,
      validatedURL: string,
      isMainFrame: boolean
    ): void => {
      if (!isMainFrame || errorCode === ERR_ABORTED) return
      done(
        new Error(`loadURL failed: ${errorDescription} (${errorCode}) loading '${validatedURL}'`)
      )
    }
    const timer = setTimeout(() => done(), timeoutMs)
    wc.on('did-finish-load', onFinish)
    wc.on('did-fail-load', onFail)
    wc.once('destroyed', onDestroyed)
  })
}

function boundedWait<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

function safeOrigin(url: string): string | null {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

export interface PreviewKeyInputLike {
  key: string
  code?: string
  control: boolean
  meta: boolean
  alt: boolean
  shift: boolean
}

/** Checks `input.code` so macOS Option dead keys (`Option+R` → `®`) still forward. */
export function shouldForwardPreviewInput(input: PreviewKeyInputLike): boolean {
  const key = input.key.toLowerCase()
  const code = input.code ?? ''
  const primary = isPrimaryModifier(input) && !(isMac() ? input.control : input.meta)
  return (
    ((key === 'i' || code === 'KeyI') && primary && !input.alt && !input.shift) ||
    ((key === 'k' || code === 'KeyK') && primary && !input.alt && !input.shift) ||
    ((key === 'r' || code === 'KeyR') && primary && input.alt) ||
    // Mod+Alt+T — new browser tab
    ((key === 't' || code === 'KeyT') && primary && input.alt && !input.shift) ||
    // Mod+Alt+W — close browser tab
    ((key === 'w' || code === 'KeyW') && primary && input.alt && !input.shift) ||
    // Mod+Shift+. — pin selection as context card
    ((key === '>' || key === '.' || code === 'Period') && primary && !input.alt && input.shift) ||
    ((key === 'backspace' || code === 'Backspace') && primary && !input.alt && input.shift) ||
    (key === 'escape' && !input.control && !input.alt && !input.meta)
  )
}

export function forwardedPreviewKeyCode(input: PreviewKeyInputLike): string {
  if (input.alt && input.code === 'KeyR') return 'r'
  if (input.alt && input.code === 'KeyT') return 't'
  if (input.alt && input.code === 'KeyW') return 'w'
  if (input.shift && input.code === 'Period') return '.'
  return input.key
}

function safeRecordDiagnostic(
  level: 'info' | 'warn' | 'error',
  tag: string,
  msg: string,
  data?: Record<string, unknown>
): void {
  try {
    getDiagnosticsLog().record({ src: 'main', level, tag, msg, data })
  } catch {
    // Unit tests run without initializing the diagnostics log file.
  }
}

export class PreviewViewHost {
  /**
   * Null until index.ts creates the main window. Mounting before then fails loudly, so a preview
   * is never silently lost.
   */
  private parentWindow: BrowserWindow | null = null
  /** Views currently running `armTabDebugger`, to prevent concurrent attach races. */
  private readonly armingViews = new WeakSet<WebContentsView>()

  constructor(private readonly events: PreviewSessionEvents) {}

  private isTabViewLive(tab: InternalBrowserTab, view: WebContentsView): boolean {
    return tab.view === view && !view.webContents.isDestroyed()
  }

  private isActiveTab(record: InternalPreviewSessionRecord, tab: InternalBrowserTab): boolean {
    return record.activeTabId === tab.id
  }

  attachWindow(window: BrowserWindow): void {
    this.parentWindow = window
  }

  applyBounds(record: InternalPreviewSessionRecord, bounds: Bounds): void {
    const view = record.view
    if (!view || view.webContents.isDestroyed()) return
    try {
      view.setBounds(this.toWindowBounds(bounds))
    } catch (err) {
      previewDrop('PreviewViewHost.ts:toWindowBounds', err)
      // setBounds throws if the view has been removed mid-call. Safe to swallow — the next setBounds
      // (or session teardown) will reconcile state.
    }
  }

  applyVisible(record: InternalPreviewSessionRecord, visible: boolean): void {
    const view = record.view
    if (!view || view.webContents.isDestroyed()) return
    try {
      view.setVisible(visible)
    } catch (err) {
      previewDrop('PreviewViewHost.ts:setVisible', err)
    }
  }

  showTab(record: InternalPreviewSessionRecord, tab: InternalBrowserTab): void {
    const view = tab.view
    if (!view || view.webContents.isDestroyed()) return
    const bounds = record.lastBounds ?? { x: 0, y: 0, width: 0, height: 0 }
    try {
      view.setBounds(this.toWindowBounds(bounds))
      view.setVisible(record.lastVisible)
    } catch (err) {
      previewDrop('PreviewViewHost.ts:setVisible', err)
    }
    this.applyZoomToTab(record, tab)
  }

  /** Hide a background warm tab view without disposing its WebContents. */
  hideTab(tab: InternalBrowserTab): void {
    const view = tab.view
    if (!view || view.webContents.isDestroyed()) return
    try {
      view.setVisible(false)
    } catch (err) {
      previewDrop('PreviewViewHost.ts:setVisible', err)
    }
    if (typeof view.webContents.executeJavaScript === 'function') {
      view.webContents.executeJavaScript(STOP_ANNOTATING_SCRIPT).catch(() => {
        // The page may be closing, and its annotate state goes with it.
      })
    }
  }

  setZoom(record: InternalPreviewSessionRecord, factor: number): void {
    const next = clampPreviewZoom(factor)
    const changed = Math.abs(next - record.session.zoomFactor) > 0.001
    record.session.zoomFactor = next
    const active = getActiveTab(record)
    if (active) {
      this.applyZoomToTab(record, active)
    } else if (record.view && !record.view.webContents.isDestroyed()) {
      try {
        if (Math.abs(record.view.webContents.getZoomFactor() - record.session.zoomFactor) > 0.001) {
          record.view.webContents.setZoomFactor(record.session.zoomFactor)
        }
      } catch {
        // View torn down mid-call — the next mount re-applies from the record.
      }
    }
    if (changed) this.events.emitChanged(record.session)
  }

  /** Current zoom factor of the host BrowserWindow, defaulting to 1 in headless/mocked contexts. */
  getParentZoomFactor(): number {
    const host = this.parentWindow
    if (!host || host.isDestroyed()) return 1
    const fn = host.webContents?.getZoomFactor
    return typeof fn === 'function' ? fn.call(host.webContents) : 1
  }

  /**
   * Renderer CSS px → window DIP, which is what `setBounds` takes.
   * Rounded because Electron's setBounds requires integers.
   */
  private toWindowBounds(bounds: Bounds): Bounds {
    const zoom = this.getParentZoomFactor()
    return {
      x: Math.round(bounds.x * zoom),
      y: Math.round(bounds.y * zoom),
      width: Math.round(bounds.width * zoom),
      height: Math.round(bounds.height * zoom)
    }
  }

  /**
   * Re-place every active mounted view from its last reported rect. Called when
   * the host zoom changes.
   */
  reapplyBounds(records: Iterable<InternalPreviewSessionRecord>): void {
    const appZoom = this.getParentZoomFactor()
    for (const record of records) {
      const view = record.view
      if (!view || !record.lastBounds || view.webContents.isDestroyed()) continue
      try {
        view.setBounds(this.toWindowBounds(record.lastBounds))
      } catch (err) {
        previewDrop('PreviewViewHost.ts:toWindowBounds', err)
      }
      const active = getActiveTab(record)
      if (
        active?.viewportOverride &&
        isFixedViewport(active.viewportOverride) &&
        view.webContents.debugger.isAttached()
      ) {
        void view.webContents.debugger
          .sendCommand(
            'Emulation.setDeviceMetricsOverride',
            buildDeviceMetricsOverrideParams(
              active.viewportOverride,
              active.viewportFitScale,
              appZoom
            )
          )
          .catch(() => {
            // Best-effort zoom sync; next resize or armTabDebugger re-applies.
          })
      }
    }
  }

  applyZoomToTab(record: InternalPreviewSessionRecord, tab: InternalBrowserTab): void {
    const view = tab.view
    if (!view || view.webContents.isDestroyed()) return
    try {
      if (Math.abs(view.webContents.getZoomFactor() - record.session.zoomFactor) > 0.001) {
        view.webContents.setZoomFactor(record.session.zoomFactor)
      }
    } catch (err) {
      previewDrop('PreviewViewHost.ts:setZoomFactor', err)
    }
  }

  /** Capture a tab's current vertical scroll position before hibernation or switch. */
  async captureTabScrollY(tab: InternalBrowserTab): Promise<number> {
    const view = tab.view
    if (!view || view.webContents.isDestroyed()) return tab.scrollY
    const exec = view.webContents.executeJavaScript
    if (typeof exec !== 'function') return tab.scrollY
    try {
      const value = await boundedWait(
        exec.call(
          view.webContents,
          'Math.round(window.scrollY || document.documentElement.scrollTop || 0)'
        ),
        SCROLL_CAPTURE_TIMEOUT_MS,
        'capture scrollY'
      )
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
        tab.scrollY = Math.round(value)
      }
    } catch {
      // Cross-origin frame, hung JS, or closing page: retain the last known scrollY.
    }
    return tab.scrollY
  }

  /** Snapshot live URL/title from a tab's WebContents before disposing its view. */
  snapshotTabMetadata(tab: InternalBrowserTab): void {
    const view = tab.view
    if (!view || view.webContents.isDestroyed()) return
    try {
      const url = view.webContents.getURL()
      if (url) tab.url = url
      const title = view.webContents.getTitle()
      if (title && title.trim()) tab.title = title.trim()
      else if (!tab.title) tab.title = fallbackTabTitle(tab.url)
    } catch {
      // Closing view; retain last recorded metadata.
    }
  }

  /**
   * Compatibility wrapper for session-level mount: creates Tab 1 when no tabs
   * exist yet, or mounts into the session's active tab.
   */
  async mount(record: InternalPreviewSessionRecord, url: string): Promise<void> {
    let tab = getActiveTab(record)
    if (!tab) {
      tab = record.tabs[0] ?? null
    }
    if (!tab) {
      tab = {
        id: randomUUID(),
        url,
        title: fallbackTabTitle(url),
        state: 'active',
        lastFocusedAt: Date.now(),
        viewportOverride: null,
        viewportFitScale: 1,
        scrollY: 0,
        canGoBack: false,
        canGoForward: false,
        view: null,
        cdpMessageListener: null,
        cdpDetachListener: null,
        loadedWithoutCdp: false
      }
      record.tabs = [tab]
      record.activeTabId = tab.id
    } else {
      record.activeTabId = tab.id
      tab.url = url
      tab.state = 'active'
      tab.lastFocusedAt = Date.now()
    }
    syncRecordFromTabs(record)
    await this.mountTab(record, tab, url, {
      activate: true,
      restoreScrollY: tab.scrollY,
      preserveViewportOverride: tab.viewportOverride !== null
    })
  }

  /**
   * Security boundary: `sandbox: true` and `contextIsolation: true`. Non-static sessions attach
   * the isolated `browserTab.js` preload only for middle-click `auxclick` interception; it exposes
   * nothing to `window`.
   */
  async mountTab(
    record: InternalPreviewSessionRecord,
    tab: InternalBrowserTab,
    url: string,
    opts?: MountTabOptions
  ): Promise<void> {
    if (!this.parentWindow || this.parentWindow.isDestroyed()) {
      throw new Error('parent BrowserWindow is not attached or has been destroyed')
    }
    const activate = opts?.activate !== false

    if (tab.view) {
      this.disposeTab(record, tab, { emitViewDisposed: activate })
    }

    const view = new WebContentsView({
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        backgroundThrottling: true,
        ...(record.session.kind !== 'static'
          ? { preload: path.join(__dirname, '../preload/browserTab.js') }
          : {}),
        ...(record.partition ? { partition: record.partition } : {})
      }
    })
    view.setBackgroundColor(currentWindowChrome().view)
    tab.view = view
    if (activate) {
      record.view = view
    }

    try {
      this.parentWindow.contentView.addChildView(view)
    } catch (err) {
      tab.view = null
      if (record.view === view) record.view = null
      try {
        if (!view.webContents.isDestroyed()) view.webContents.close()
      } catch {
        // Best-effort cleanup of the orphaned WebContentsView.
      }
      throw new Error(`addChildView failed: ${(err as Error).message}`)
    }

    try {
      await this.wireTabView(record, tab, view, url, {
        activate,
        restoreScrollY: opts?.restoreScrollY,
        preserveViewportOverride: opts?.preserveViewportOverride
      })
    } catch (err) {
      if (tab.view === view) {
        this.disposeTab(record, tab, { emitViewDisposed: activate && record.view === view })
      }
      throw err
    }
  }

  private async wireTabView(
    record: InternalPreviewSessionRecord,
    tab: InternalBrowserTab,
    view: WebContentsView,
    url: string,
    opts: MountTabOptions
  ): Promise<void> {
    const activate = opts.activate !== false
    this.placeInitial(record, view, activate)
    this.forwardShortcuts(record, tab, view)
    this.interceptWindowOpen(record, view)
    this.trackTabMetadata(record, tab, view)
    this.trackZoomAndNavigation(record, tab, view)

    if (activate) {
      await this.firstLoadActive(record, tab, view, url, opts)
    } else {
      await this.firstLoadBackground(record, tab, view, url)
    }

    if (!this.isTabViewLive(tab, view)) {
      throw new Error('webContents was disposed during mount')
    }
    this.watchTabHealth(record, tab, view, url)
  }

  /**
   * Apply bounds + visibility from whatever the renderer has already told us.
   * Background warm tabs always mount hidden (`setVisible(false)`).
   */
  private placeInitial(
    record: InternalPreviewSessionRecord,
    view: WebContentsView,
    activate: boolean
  ): void {
    const initialBounds = record.lastBounds ?? { x: 0, y: 0, width: 0, height: 0 }
    try {
      view.setBounds(this.toWindowBounds(initialBounds))
      view.setVisible(activate ? record.lastVisible : false)
    } catch (err) {
      previewDrop('PreviewViewHost.ts:setVisible', err)
    }
  }

  private forwardShortcuts(
    record: InternalPreviewSessionRecord,
    tab: InternalBrowserTab,
    view: WebContentsView
  ): void {
    view.webContents.on('before-input-event', (event, input) => {
      if (!this.isTabViewLive(tab, view) || !this.isActiveTab(record, tab)) return
      if (input.type !== 'keyDown') return
      const pw = this.parentWindow
      if (!pw || pw.isDestroyed()) return

      if (isPrimaryModifier(input)) {
        const zoomKey = zoomKeyFromCode(input.code)
        if (zoomKey) {
          event.preventDefault()
          const current = record.session.zoomFactor
          this.setZoom(record, zoomKey === 'reset' ? 1 : stepPreviewZoom(current, zoomKey))
          return
        }
      }

      if (shouldForwardPreviewInput(input)) {
        event.preventDefault()
        pw.webContents.focus()
        pw.webContents.sendInputEvent({
          type: 'keyDown',
          keyCode: forwardedPreviewKeyCode(input),
          modifiers: [
            ...(input.control ? (['control'] as const) : []),
            ...(input.shift ? (['shift'] as const) : []),
            ...(input.alt ? (['alt'] as const) : []),
            ...(input.meta ? (['meta'] as const) : [])
          ]
        })
      }
    })
  }

  /**
   * Intercept `window.open` / `target="_blank"` / Electron middle-clicks so no
   * stray popup window ever escapes the Browser panel.
   */
  private interceptWindowOpen(record: InternalPreviewSessionRecord, view: WebContentsView): void {
    const wc = view.webContents
    if (typeof wc.setWindowOpenHandler !== 'function') return
    wc.setWindowOpenHandler((details) => {
      const targetUrl = details?.url ?? ''
      const disposition = details?.disposition
      if (record.session.kind !== 'static' && isHttpUrl(targetUrl)) {
        const activate = disposition !== 'background-tab'
        this.events.openLinkInNewTab?.(record.session.id, targetUrl, { activate, disposition })
      } else {
        safeRecordDiagnostic('info', 'browser:popup-blocked', 'Blocked popup in Browser view', {
          sessionId: record.session.id,
          url: targetUrl,
          disposition,
          openedInTab: false
        })
      }
      return { action: 'deny' }
    })
  }

  private trackTabMetadata(
    record: InternalPreviewSessionRecord,
    tab: InternalBrowserTab,
    view: WebContentsView
  ): void {
    view.webContents.on('page-title-updated', (_event, title) => {
      if (!this.isTabViewLive(tab, view)) return
      const next = (title ?? '').trim() || fallbackTabTitle(tab.url)
      if (tab.title === next) return
      tab.title = next
      syncRecordFromTabs(record)
      this.events.emitChanged(record.session)
    })
    view.webContents.on('page-favicon-updated', (_event, favicons) => {
      if (!this.isTabViewLive(tab, view)) return
      const next = favicons?.[0] || undefined
      if (tab.faviconUrl === next) return
      tab.faviconUrl = next
      syncRecordFromTabs(record)
      this.events.emitChanged(record.session)
    })
  }

  private trackZoomAndNavigation(
    record: InternalPreviewSessionRecord,
    tab: InternalBrowserTab,
    view: WebContentsView
  ): void {
    view.webContents.on('zoom-changed', (_event, direction) => {
      if (!this.isTabViewLive(tab, view) || !this.isActiveTab(record, tab)) return
      const next = stepPreviewZoom(record.session.zoomFactor, direction)
      setImmediate(() => {
        if (!this.isTabViewLive(tab, view) || !this.isActiveTab(record, tab)) return
        this.setZoom(record, next)
      })
    })
    view.webContents.on('did-navigate', (_event, navigatedUrl) => {
      if (!this.isTabViewLive(tab, view)) return
      this.applyZoomToTab(record, tab)
      if (navigatedUrl === 'about:blank' && record.session.status !== 'ready') return
      this.handleTabNavigated(record, tab, view, navigatedUrl)
    })
    view.webContents.on('did-navigate-in-page', (_event, navigatedUrl, isMainFrame) => {
      if (!isMainFrame || !this.isTabViewLive(tab, view)) return
      this.handleTabNavigated(record, tab, view, navigatedUrl)
    })
  }

  private handleTabNavigated(
    record: InternalPreviewSessionRecord,
    tab: InternalBrowserTab,
    view: WebContentsView,
    navigatedUrl: string
  ): void {
    const prevFallback = fallbackTabTitle(tab.url)
    if (navigatedUrl) {
      tab.url = navigatedUrl
      if (!tab.title || tab.title === prevFallback) {
        tab.title = fallbackTabTitle(navigatedUrl)
      }
    }
    const history = view.webContents.navigationHistory
    tab.canGoBack = history?.canGoBack() ?? false
    tab.canGoForward = history?.canGoForward() ?? false
    syncRecordFromTabs(record)
    if (this.isActiveTab(record, tab)) {
      this.events.emit('session:navigated', {
        sessionId: record.session.id,
        tabId: tab.id,
        url: navigatedUrl,
        canGoBack: tab.canGoBack,
        canGoForward: tab.canGoForward
      })
    } else {
      this.events.emitChanged(record.session)
    }
  }

  private async firstLoadActive(
    record: InternalPreviewSessionRecord,
    tab: InternalBrowserTab,
    view: WebContentsView,
    url: string,
    opts: MountTabOptions
  ): Promise<void> {
    if (view.webContents.isDestroyed()) {
      throw new Error('webContents was destroyed before debugger.attach')
    }
    // Load about:blank first so CDP domain enables have a target document.
    tab.loadedWithoutCdp = false
    await view.webContents.loadURL('about:blank').catch((err) => {
      previewDrop('PreviewViewHost.ts:Error', err)
      return undefined
    })
    if (!this.isTabViewLive(tab, view)) {
      throw new Error('webContents was destroyed before debugger.attach')
    }
    try {
      await this.armTabDebugger(record, tab, true, opts.preserveViewportOverride ?? false)
    } catch (err) {
      throw new Error(`debugger.attach failed: ${(err as Error).message}`)
    }
    if (!this.isTabViewLive(tab, view)) {
      throw new Error('webContents was destroyed before loadURL')
    }

    if (url !== 'about:blank') {
      try {
        await view.webContents.loadURL(url)
      } catch (err) {
        if (!this.isTabViewLive(tab, view)) {
          throw new Error('webContents was destroyed during loadURL')
        }
        if (!isAbortedLoad(err)) throw new Error(`loadURL failed: ${(err as Error).message}`)
        await waitForReplacementLoad(view.webContents, PREVIEW_NAV_TIMEOUT_MS)
      }
      if (!this.isTabViewLive(tab, view)) {
        throw new Error('webContents was destroyed during loadURL')
      }
    }

    if (
      opts.restoreScrollY &&
      opts.restoreScrollY > 0 &&
      typeof view.webContents.executeJavaScript === 'function'
    ) {
      const y = Math.round(opts.restoreScrollY)
      await view.webContents
        .executeJavaScript(
          `(() => { const y = ${y}; window.scrollTo(0, y); requestAnimationFrame(() => window.scrollTo(0, y)); })()`
        )
        .catch(() => {
          // Best-effort scroll restore on newly loaded pages.
        })
    }

    const history = view.webContents.navigationHistory
    if (history?.canGoBack()) {
      history.clear()
      this.handleTabNavigated(record, tab, view, view.webContents.getURL() || url)
    } else {
      tab.url = view.webContents.getURL() || url
      tab.canGoBack = history?.canGoBack() ?? false
      tab.canGoForward = history?.canGoForward() ?? false
    }
    const title = view.webContents.getTitle()
    if (title && title.trim()) {
      tab.title = title.trim()
    } else if (!tab.title) {
      tab.title = fallbackTabTitle(tab.url)
    }
    syncRecordFromTabs(record)
    this.applyZoomToTab(record, tab)
  }

  private async firstLoadBackground(
    record: InternalPreviewSessionRecord,
    tab: InternalBrowserTab,
    view: WebContentsView,
    url: string
  ): Promise<void> {
    tab.loadedWithoutCdp = url !== 'about:blank'
    try {
      await view.webContents.loadURL(url)
    } catch (err) {
      if (!this.isTabViewLive(tab, view)) return
      if (!isAbortedLoad(err)) {
        recordDiagnostic({
          level: 'warn',
          tag: 'preview:lifecycle',
          msg: 'background tab load failed',
          data: { sessionId: record.session.id, error: serializeError(err) }
        })
        return
      }
      await waitForReplacementLoad(view.webContents, PREVIEW_NAV_TIMEOUT_MS).catch(() => {
        // Background tab failure stays contained to that tab.
      })
    }
    if (!this.isTabViewLive(tab, view)) return
    const history = view.webContents.navigationHistory
    tab.url = view.webContents.getURL() || url
    tab.canGoBack = history?.canGoBack() ?? false
    tab.canGoForward = history?.canGoForward() ?? false
    const title = view.webContents.getTitle()
    if (title && title.trim()) {
      tab.title = title.trim()
    } else if (!tab.title) {
      tab.title = fallbackTabTitle(tab.url)
    }
    this.applyZoomToTab(record, tab)
    syncRecordFromTabs(record)
    this.events.emitChanged(record.session)
  }

  /** Crash recovery, responsiveness breadcrumbs, re-attach on reload, dead-server detection. */
  private watchTabHealth(
    record: InternalPreviewSessionRecord,
    tab: InternalBrowserTab,
    view: WebContentsView,
    url: string
  ): void {
    view.webContents.on('render-process-gone', (_event, details) => {
      if (!this.isTabViewLive(tab, view)) return
      if (record.session.status !== 'ready') return

      recordDiagnostic({
        level: 'warn',
        tag: 'preview:lifecycle',
        msg: 'renderer process gone',
        data: {
          sessionId: record.session.id,
          reason: details.reason,
          exitCode: details.exitCode
        }
      })
      // Background tab crash: hibernate just that tab so the active tab stays healthy.
      if (!this.isActiveTab(record, tab)) {
        tab.state = 'hibernated'
        tab.canGoBack = false
        tab.canGoForward = false
        this.disposeTab(record, tab, { emitViewDisposed: false })
        syncRecordFromTabs(record)
        this.events.emitChanged(record.session)
        return
      }

      const now = Date.now()
      record.renderCrashes = record.renderCrashes.filter((t) => now - t < RENDER_CRASH_WINDOW_MS)
      record.renderCrashes.push(now)
      if (record.renderCrashes.length >= RENDER_CRASH_LIMIT) {
        record.renderCrashes = []
        this.events.failSession(record, {
          reason: 'page-crashed',
          message:
            `The page crashed ${RENDER_CRASH_LIMIT} times in ${RENDER_CRASH_WINDOW_MS / 1000} s ` +
            `(last: ${details.reason}), so Kleron stopped reloading it. Fix the page, then restart the preview.`
        })
        return
      }
      if (tab.url) {
        view.webContents.loadURL(tab.url).catch((err) => {
          previewDrop('PreviewViewHost.ts:render-process-gone reload', err, {
            sessionId: record.session.id
          })
          // If reload also fails, the screenshot loop surfaces it and user can restart.
        })
      }
    })

    view.webContents.on('unresponsive', () => {
      recordDiagnostic({
        level: 'warn',
        tag: 'preview:lifecycle',
        msg: 'page became unresponsive',
        data: { sessionId: record.session.id }
      })
    })
    view.webContents.on('responsive', () => {
      recordDiagnostic({
        level: 'info',
        tag: 'preview:lifecycle',
        msg: 'page responsive again',
        data: { sessionId: record.session.id }
      })
    })

    view.webContents.on('did-finish-load', () => {
      if (!this.isTabViewLive(tab, view)) return
      this.applyZoomToTab(record, tab)
      const prevUrl = tab.url
      const prevTitle = tab.title
      const liveUrl = view.webContents.getURL()
      const liveTitle = view.webContents.getTitle()
      if (liveUrl) tab.url = liveUrl
      if (liveTitle && liveTitle.trim()) tab.title = liveTitle.trim()
      if (tab.url !== prevUrl || tab.title !== prevTitle) {
        syncRecordFromTabs(record)
        this.events.emitChanged(record.session)
      }
      if (record.session.status !== 'ready' || !this.isActiveTab(record, tab)) return

      if (!view.webContents.debugger.isAttached() && !this.armingViews.has(view)) {
        this.armTabDebugger(record, tab, false, true).then(
          () => {
            if (this.isTabViewLive(tab, view) && this.isActiveTab(record, tab)) {
              this.events.emitChanged(record.session)
            }
          },
          (err) => {
            if (!this.isTabViewLive(tab, view) || !this.isActiveTab(record, tab)) return
            recordDiagnostic({
              level: 'warn',
              tag: 'preview:lifecycle',
              msg: 'debugger re-attach failed',
              data: { sessionId: record.session.id, error: serializeError(err) }
            })
            record.session.debuggerAttached = false
            this.events.emitChanged(record.session)
          }
        )
      }
      void captureRetentionScreenshot(record)
    })

    const serverOrigin = safeOrigin(url)
    view.webContents.on(
      'did-fail-load',
      (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
        if (!this.isTabViewLive(tab, view)) return
        if (record.session.status !== 'ready') return
        if (errorCode !== ERR_ABORTED) {
          recordDiagnostic({
            level: 'warn',
            tag: 'preview:lifecycle',
            msg: 'main-frame load failed',
            data: {
              sessionId: record.session.id,
              errorCode,
              errorDescription,
              origin: safeOrigin(validatedURL),
              isMainFrame
            }
          })
        }
        if (
          this.isActiveTab(record, tab) &&
          errorCode === ERR_CONNECTION_REFUSED &&
          isMainFrame &&
          serverOrigin !== null &&
          safeOrigin(validatedURL) === serverOrigin
        ) {
          setImmediate(() => {
            if (record.view !== view || record.session.status !== 'ready') return
            this.events.failSession(record, {
              reason: 'server-unreachable',
              message:
                `The server at ${serverOrigin} stopped answering (connection refused), so the ` +
                'preview was closed. Restart the preview, or start the server again.',
              ptyTail: record.run?.logTail()
            })
          })
        }
      }
    )
  }

  /**
   * Removes any prior tracked `'message'` and `'detach'` listeners before installing new ones, so
   * tab switches never leak listeners. Then re-enables claimed domains and applies the tab's
   * `viewportOverride`.
   */
  async armTabDebugger(
    record: InternalPreviewSessionRecord,
    tab: InternalBrowserTab,
    freshView: boolean,
    preserveViewportOverride = true
  ): Promise<void> {
    const view = tab.view
    if (!view || !this.isTabViewLive(tab, view) || !this.isActiveTab(record, tab)) {
      if (freshView) throw new Error('webContents was destroyed before debugger.attach')
      return
    }
    if (this.armingViews.has(view)) return
    this.armingViews.add(view)
    try {
      const dbg = view.webContents.debugger
      if (tab.cdpMessageListener) {
        dbg.removeListener('message', tab.cdpMessageListener)
        tab.cdpMessageListener = null
      }
      if (tab.cdpDetachListener) {
        dbg.removeListener('detach', tab.cdpDetachListener)
        tab.cdpDetachListener = null
      }

      const onMessage = (_event: Electron.Event, method: string, params: unknown): void => {
        if (!this.isTabViewLive(tab, view) || !this.isActiveTab(record, tab)) return
        for (const listener of record.cdpListeners) {
          try {
            listener(method, params)
          } catch (err) {
            recordDiagnostic({
              level: 'warn',
              tag: 'preview:lifecycle',
              msg: 'a CDP listener threw',
              data: { sessionId: record.session.id, method, error: serializeError(err) }
            })
          }
        }
      }
      const onDetach = (_event: Electron.Event, reason: string): void => {
        if (!this.isTabViewLive(tab, view) || !this.isActiveTab(record, tab)) return
        recordDiagnostic({
          level: 'warn',
          tag: 'preview:lifecycle',
          msg: 'CDP debugger detached',
          data: { sessionId: record.session.id, reason }
        })
        if (record.session.debuggerAttached) {
          record.session.debuggerAttached = false
          this.events.emitChanged(record.session)
        }
      }

      tab.cdpMessageListener = onMessage
      tab.cdpDetachListener = onDetach
      dbg.on('message', onMessage)
      dbg.on('detach', onDetach)

      if (!dbg.isAttached()) {
        dbg.attach('1.3')
      }
      if (!this.isTabViewLive(tab, view) || !this.isActiveTab(record, tab)) {
        if (freshView) throw new Error('webContents was destroyed during debugger.attach')
        return
      }
      record.session.debuggerAttached = true
      record.debuggerEpoch += 1
      if (this.events.isCacheDisabled?.()) {
        record.domainRefs.acquire('Network', CACHE_DOMAIN_OWNER)
      } else {
        record.domainRefs.release('Network', CACHE_DOMAIN_OWNER)
      }
      for (const domain of record.domainRefs.domains()) {
        if (!this.isTabViewLive(tab, view) || !this.isActiveTab(record, tab) || !dbg.isAttached()) {
          if (freshView) throw new Error('webContents was destroyed while enabling CDP domains')
          return
        }
        try {
          await boundedWait(
            dbg.sendCommand(`${domain}.enable`),
            ARM_ENABLE_TIMEOUT_MS,
            `${domain}.enable`
          )
        } catch (err) {
          previewDrop('PreviewViewHost.ts:re-enable-domain', err, {
            sessionId: record.session.id,
            domain
          })
        }
      }
      if (!this.isTabViewLive(tab, view) || !this.isActiveTab(record, tab) || !dbg.isAttached()) {
        if (freshView) throw new Error('webContents was destroyed during debugger arm')
        return
      }
      // Network.setCacheDisabled silently no-ops unless the Network domain is enabled first.
      if (this.events.isCacheDisabled?.()) {
        try {
          await boundedWait(
            dbg.sendCommand('Network.setCacheDisabled', { cacheDisabled: true }),
            ARM_ENABLE_TIMEOUT_MS,
            'Network.setCacheDisabled'
          )
        } catch (err) {
          previewDrop('PreviewViewHost.ts:set-cache-disabled', err, {
            sessionId: record.session.id
          })
        }
      }
      if (freshView && !preserveViewportOverride) {
        tab.viewportOverride = null
        tab.viewportFitScale = 1
      }
      record.viewportOverride = tab.viewportOverride
      if (tab.viewportOverride) {
        try {
          await boundedWait(
            dbg.sendCommand(
              'Emulation.setDeviceMetricsOverride',
              buildDeviceMetricsOverrideParams(
                tab.viewportOverride,
                tab.viewportFitScale,
                this.getParentZoomFactor()
              )
            ),
            ARM_ENABLE_TIMEOUT_MS,
            'Emulation.setDeviceMetricsOverride'
          )
        } catch (err) {
          previewDrop('PreviewViewHost.ts:re-apply-viewport', err, {
            sessionId: record.session.id
          })
        }
      }
      if (!this.isTabViewLive(tab, view) || !this.isActiveTab(record, tab)) {
        if (freshView) throw new Error('webContents was destroyed before debugger-attached emit')
        return
      }
      const event: DebuggerAttachedEvent = {
        sessionId: record.session.id,
        epoch: record.debuggerEpoch,
        freshView,
        tabId: tab.id
      }
      record.pendingEnables = []
      try {
        this.events.emit('session:debugger-attached', event)
      } finally {
        const pending = record.pendingEnables
        record.pendingEnables = null
        await boundedWait(Promise.all(pending), ARM_ENABLE_TIMEOUT_MS, 'domain enables').catch(
          (err) =>
            previewDrop('PreviewViewHost.ts:domain-enables', err, { sessionId: record.session.id })
        )
      }
      const needsUncachedReload = !freshView && tab.loadedWithoutCdp
      tab.loadedWithoutCdp = false
      if (
        needsUncachedReload &&
        this.events.isCacheDisabled?.() &&
        this.isTabViewLive(tab, view) &&
        this.isActiveTab(record, tab) &&
        dbg.isAttached()
      ) {
        const liveUrl = view.webContents.getURL()
        const hasLiveDoc = !!liveUrl && liveUrl !== 'about:blank'
        const cmd = hasLiveDoc
          ? dbg.sendCommand('Page.reload', { ignoreCache: true })
          : tab.url && tab.url !== 'about:blank'
            ? dbg.sendCommand('Page.navigate', { url: tab.url })
            : null
        if (cmd) {
          try {
            await boundedWait(cmd, ARM_ENABLE_TIMEOUT_MS, 'Page.reload')
          } catch (err) {
            previewDrop('PreviewViewHost.ts:reload-background-tab', err, {
              sessionId: record.session.id
            })
          }
        }
      }
    } finally {
      this.armingViews.delete(view)
    }
  }

  /**
   * Explicitly remove tracked CDP listeners and detach the debugger from a tab's
   * `WebContentsView` so inactive/warm tabs have zero CDP overhead and never
   * leak events or listeners.
   */
  disarmTabDebugger(_record: InternalPreviewSessionRecord, tab: InternalBrowserTab): void {
    const view = tab.view
    const msgListener = tab.cdpMessageListener
    const detachListener = tab.cdpDetachListener
    tab.cdpMessageListener = null
    tab.cdpDetachListener = null
    if (!view || view.webContents.isDestroyed()) return
    const dbg = view.webContents.debugger
    try {
      if (msgListener) dbg.removeListener('message', msgListener)
    } catch {
      // Debugger may already be torn down.
    }
    try {
      if (detachListener) dbg.removeListener('detach', detachListener)
    } catch {
      // Debugger may already be torn down.
    }
    try {
      if (dbg.isAttached()) dbg.detach()
    } catch (err) {
      previewDrop('PreviewViewHost.ts:detach', err)
      // Detach failures are logged by Electron; do not halt teardown or switch.
    }
  }

  /**
   * Tear down a single tab's `WebContentsView` using the strict
   * disarm/detach → removeChildView → close ordering.
   */
  disposeTab(
    record: InternalPreviewSessionRecord,
    tab: InternalBrowserTab,
    opts: DisposeTabOptions
  ): void {
    const view = tab.view
    if (!view) return
    this.disarmTabDebugger(record, tab)
    tab.view = null
    if (record.view === view) {
      record.view = null
    }

    try {
      if (this.parentWindow && !this.parentWindow.isDestroyed()) {
        this.parentWindow.contentView.removeChildView(view)
      }
    } catch (err) {
      previewDrop('PreviewViewHost.ts:removeChildView', err)
      // removeChildView throws if the view was never attached or parent is closing.
    }

    try {
      if (!view.webContents.isDestroyed()) {
        view.webContents.close()
      }
    } catch (err) {
      previewDrop('PreviewViewHost.ts:close', err)
    }

    if (opts.emitViewDisposed) {
      record.session.debuggerAttached = false
      this.events.emit('session:view-disposed', { sessionId: record.session.id })
    }
  }

  disposeAll(record: InternalPreviewSessionRecord): void {
    let hadActiveView = record.view !== null
    for (const tab of record.tabs) {
      if (tab.view) {
        if (record.activeTabId === tab.id) hadActiveView = true
        this.disposeTab(record, tab, { emitViewDisposed: false })
      }
    }
    if (record.view) {
      const stray = record.view
      record.view = null
      try {
        if (!stray.webContents.isDestroyed() && stray.webContents.debugger.isAttached()) {
          stray.webContents.debugger.detach()
        }
      } catch (err) {
        previewDrop('PreviewViewHost.ts:detach', err)
      }
      try {
        if (this.parentWindow && !this.parentWindow.isDestroyed()) {
          this.parentWindow.contentView.removeChildView(stray)
        }
      } catch (err) {
        previewDrop('PreviewViewHost.ts:removeChildView', err)
      }
      try {
        if (!stray.webContents.isDestroyed()) stray.webContents.close()
      } catch (err) {
        previewDrop('PreviewViewHost.ts:close', err)
      }
    }
    if (hadActiveView) {
      record.session.debuggerAttached = false
      this.events.emit('session:view-disposed', { sessionId: record.session.id })
    }
  }

  /** Compatibility alias: dispose all views owned by the session record. */
  dispose(record: InternalPreviewSessionRecord): void {
    this.disposeAll(record)
  }
}
