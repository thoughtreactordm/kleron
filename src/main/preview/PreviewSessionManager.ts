// PreviewSessionManager: the single authority for preview sessions. The start/stop/sleep state
// machine is PreviewServerLifecycle.
import { createDropRecorder } from '../diagnostics/record'
import { EventEmitter } from 'events'
import { randomUUID } from 'crypto'
import type { BrowserWindow, WebContents, WebContentsView } from 'electron'
import { getDiagnosticsLog } from '../diagnostics/mainDiagnostics'
import { settingsService } from '../services/SettingsService'
import { getShellSpawnConfig } from '../services/shells'
import { detectSupport as detectSupportFn } from './previewSupportDetection'
import { CdpDomainRefs } from './cdpDomains'
import {
  settleOn,
  settleProbeExpression,
  type SettleEvent,
  type SettleOutcome,
  type SettleSource
} from './previewSettle'
import {
  clampPreviewZoom,
  isFixedViewport,
  normalizeManualPreviewUrl
} from '@shared/preview/preview'
import type {
  BrowserTab,
  CreateBrowserTabOptions,
  PreviewSession,
  ProjectSupport,
  CreatePreviewSessionOptions,
  PreviewFailure,
  HmrSignal
} from '@shared/preview/preview'
import { isHttpUrl, PreviewViewHost } from './PreviewViewHost'
import { PreviewServerLifecycle } from './PreviewServerLifecycle'
import {
  CACHE_DOMAIN_OWNER,
  PREVIEW_NAV_TIMEOUT_MS,
  buildDeviceMetricsOverrideParams,
  fallbackTabTitle,
  getActiveTab,
  syncRecordFromTabs,
  toBrowserTabSnapshot,
  type InternalBrowserTab,
  type InternalPreviewSessionRecord,
  type PreviewLoadResult,
  type PreviewSettleOptions,
  type PreviewViewportOverride
} from './previewSessionRecord'

const previewDrop = createDropRecorder('preview:drop', 'preview best-effort step failed')

export type {
  DebuggerAttachedEvent,
  PreviewLoadResult,
  PreviewSettleOptions,
  PreviewViewportOverride
} from './previewSessionRecord'

const DEFAULT_PROJECT_SUPPORT: ProjectSupport = {
  framework: 'unknown',
  previewable: 'unknown',
  reason: 'No support detection performed (skeleton default)',
  devCommand: null
}

const DEFAULT_MAX_WARM_TABS = 4
const MIN_MAX_WARM_TABS = 1
const MAX_MAX_WARM_TABS = 8
const LINK_OPEN_DEDUP_MS = 100

function clampMaxWarmTabs(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_MAX_WARM_TABS
  return Math.min(MAX_MAX_WARM_TABS, Math.max(MIN_MAX_WARM_TABS, Math.round(raw)))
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

/**
 * One instance is built at startup and owns all preview sessions. Extends EventEmitter for
 * session:changed, session:url-detected, session:failed, session:crashed, session:tab-switched,
 * and the CDP events session:debugger-attached, session:navigated, session:view-disposed and
 * session:surface.
 */
export class PreviewSessionManager extends EventEmitter {
  private records = new Map<string, InternalPreviewSessionRecord>()

  private readonly pendingCaptures = new Map<string, Promise<string | null>>()
  /** Recent link-to-tab opens keyed by `${sessionId}::${url}` to dedupe auxclick + windowOpen. */
  private readonly recentLinkOpens = new Map<string, number>()
  private lastMaxWarmTabs: number
  private lastDisableCache: boolean
  private readonly unsubSettingsChange: (() => void) | null
  private readonly view = new PreviewViewHost({
    emit: (event, payload) => this.emit(event, payload),
    emitChanged: (session) => this.emitChanged(session),
    failSession: (record, failure) => this.lifecycle.failSession(record, failure),
    openLinkInNewTab: (sessionId, url, opts) => {
      void this.openLinkInNewTab(sessionId, url, opts).catch((err) => {
        previewDrop('PreviewSessionManager.ts:openLinkInNewTab', err, { sessionId })
      })
    },
    isCacheDisabled: () => this.getCacheDisabled()
  })
  private readonly lifecycle = new PreviewServerLifecycle(this.records, this.view, {
    emit: (event, payload) => this.emit(event, payload),
    emitChanged: (session) => this.emitChanged(session)
  })

  constructor() {
    super()
    this.lastMaxWarmTabs = this.getMaxWarmTabs()
    this.lastDisableCache = this.getCacheDisabled()
    this.unsubSettingsChange =
      typeof settingsService?.onChange === 'function'
        ? settingsService.onChange((settings) => {
            const nextWarmTabs = clampMaxWarmTabs(settings?.['browser.maxWarmTabs'])
            if (nextWarmTabs !== this.lastMaxWarmTabs) {
              this.lastMaxWarmTabs = nextWarmTabs
              for (const record of this.records.values()) {
                if (record.session.kind === 'static' || record.session.status !== 'ready') continue
                void this.enforceWarmTabCap(record.session.id).catch((err) => {
                  previewDrop('PreviewSessionManager.ts:enforceWarmTabCap', err, {
                    sessionId: record.session.id
                  })
                })
              }
            }
            const nextDisableCache = settings?.['browser.disableCache'] === true
            if (nextDisableCache !== this.lastDisableCache) {
              this.lastDisableCache = nextDisableCache
              void this.syncDisableCache(nextDisableCache)
            }
          })
        : null
  }

  /** Clean up manager-level settings subscription (used in tests). */
  dispose(): void {
    this.unsubSettingsChange?.()
  }

  private getMaxWarmTabs(): number {
    try {
      return clampMaxWarmTabs(settingsService.get('browser.maxWarmTabs'))
    } catch {
      // Fallback when SettingsService is unavailable in isolated tests.
      return DEFAULT_MAX_WARM_TABS
    }
  }

  private getCacheDisabled(): boolean {
    try {
      return settingsService.get('browser.disableCache') === true
    } catch {
      // Fallback when SettingsService is unavailable in isolated tests.
      return false
    }
  }

  private async syncDisableCache(disabled: boolean): Promise<void> {
    for (const record of this.records.values()) {
      if (record.session.status === 'stopped') continue
      const sessionId = record.session.id
      try {
        if (disabled) {
          await this.enableDomain(sessionId, 'Network', CACHE_DOMAIN_OWNER)
          if (this.lastDisableCache !== true) return
          const view = record.view
          if (view && !view.webContents.isDestroyed() && view.webContents.debugger.isAttached()) {
            await view.webContents.debugger.sendCommand('Network.setCacheDisabled', {
              cacheDisabled: true
            })
          }
        } else {
          const view = record.view
          if (view && !view.webContents.isDestroyed() && view.webContents.debugger.isAttached()) {
            await view.webContents.debugger.sendCommand('Network.setCacheDisabled', {
              cacheDisabled: false
            })
          }
          if (this.lastDisableCache !== false) return
          await this.disableDomain(sessionId, 'Network', CACHE_DOMAIN_OWNER)
        }
      } catch (err) {
        previewDrop('PreviewSessionManager.ts:syncDisableCache', err, { sessionId })
      }
    }
  }

  /**
   * Inject the BrowserWindow whose contentView hosts the preview's WebContentsView. It is passed
   * in, not grabbed globally, so the manager has no implicit app singleton dependency. Call once
   * at startup, before any session starts.
   */
  attachWindow(window: BrowserWindow): void {
    this.view.attachWindow(window)
  }

  detectSupport(projectRoot: string): Promise<ProjectSupport> {
    return detectSupportFn(projectRoot)
  }

  create(opts: CreatePreviewSessionOptions): PreviewSession {
    const now = Date.now()
    const kind = opts.kind ?? 'dev-server'
    if (kind === 'dev-server' && opts.projectRoot) this.lifecycle.pruneStopped(opts.projectRoot)
    const session: PreviewSession = {
      id: randomUUID(),
      kind,
      worktreeId: opts.worktreeId ?? null,
      projectRoot: opts.projectRoot ?? null,
      projectSupport: opts.projectSupport ?? {
        ...DEFAULT_PROJECT_SUPPORT,
        devCommand: opts.devCommand ?? null
      },
      tabs: [],
      activeTabId: null,
      status: 'idle',
      devServerPtyId: null,
      url: null,
      staticUrl: opts.staticUrl ?? null,
      debuggerAttached: false,
      zoomFactor: clampPreviewZoom(opts.zoomFactor ?? 1),
      lastErrorLog: null,
      lastActiveAt: now,
      createdAt: now
    }
    this.records.set(session.id, {
      session,
      runId: 0,
      run: null,
      renderCrashes: [],
      tabs: [],
      activeTabId: null,
      initialUrl: null,
      tabSwitchSeq: 0,
      view: null,
      lastBounds: null,
      lastVisible: true,
      screenshotInterval: null,
      retainedScreenshotDataUri: null,
      stopping: false,
      customCwd: opts.cwd ?? null,
      customEnv: opts.env ?? null,
      partition: kind === 'static' ? (opts.partition ?? null) : null,
      cdpListeners: new Set(),
      domainRefs: new CdpDomainRefs(),
      debuggerEpoch: 0,
      pendingEnables: null,
      lastFailure: null,
      viewportOverride: null
    })
    this.emitChanged(session)
    return session
  }

  start(sessionId: string): Promise<PreviewSession> {
    return this.lifecycle.start(sessionId)
  }

  stop(sessionId: string): Promise<void> {
    return this.lifecycle.stop(sessionId)
  }

  restart(sessionId: string): Promise<PreviewSession> {
    return this.lifecycle.restart(sessionId)
  }

  stopAll(): Promise<void> {
    return this.lifecycle.stopAll()
  }

  stopByProjectRoot(projectRoot: string): Promise<void> {
    return this.lifecycle.stopByProjectRoot(projectRoot)
  }

  stopDevServersOutside(roots: readonly string[]): Promise<void> {
    return this.lifecycle.stopDevServersOutside(roots)
  }

  sleep(sessionId: string): Promise<void> {
    return this.lifecycle.sleep(sessionId)
  }

  wake(sessionId: string): Promise<PreviewSession> {
    return this.lifecycle.wake(sessionId)
  }

  /** Active tab id for `sessionId`, or null when no tab is mounted. */
  getActiveTabId(sessionId: string): string | null {
    return this.records.get(sessionId)?.activeTabId ?? null
  }

  findSessionByWebContents(wc: WebContents): { sessionId: string; tabId: string } | null {
    for (const record of this.records.values()) {
      for (const tab of record.tabs) {
        if (tab.view && !tab.view.webContents.isDestroyed() && tab.view.webContents === wc) {
          return { sessionId: record.session.id, tabId: tab.id }
        }
      }
    }
    return null
  }

  async createTab(sessionId: string, opts?: CreateBrowserTabOptions): Promise<BrowserTab> {
    const record = this.records.get(sessionId)
    if (!record) throw new Error(`[PreviewSessionManager.createTab] no session id="${sessionId}"`)
    if (record.session.kind === 'static') {
      throw new Error(`[PreviewSessionManager.createTab] static sessions do not support tabs`)
    }
    if (record.session.status !== 'ready') {
      throw new Error(
        `[PreviewSessionManager.createTab] session id="${sessionId}" is not ready (status="${record.session.status}")`
      )
    }

    const rawUrl = opts?.url?.trim()
    const targetUrl =
      rawUrl === 'about:blank'
        ? 'about:blank'
        : rawUrl
          ? (normalizeManualPreviewUrl(rawUrl) ?? 'about:blank')
          : (record.initialUrl ?? 'about:blank')
    const activate = opts?.activate ?? true
    const now = Date.now()

    const newTab: InternalBrowserTab = {
      id: randomUUID(),
      url: targetUrl,
      title: fallbackTabTitle(targetUrl),
      state: activate ? 'active' : 'warm',
      lastFocusedAt: now,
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

    const cap = this.getMaxWarmTabs()

    if (activate) {
      const seq = ++record.tabSwitchSeq
      const outgoing = getActiveTab(record)
      const previousTabId = outgoing?.id ?? null
      if (outgoing) {
        if (outgoing.view) {
          await this.view.captureTabScrollY(outgoing)
          this.view.snapshotTabMetadata(outgoing)
          this.view.disarmTabDebugger(record, outgoing)
          this.view.hideTab(outgoing)
          outgoing.state = 'warm'
        } else {
          outgoing.state = 'hibernated'
        }
      }

      record.tabs.push(newTab)
      record.activeTabId = newTab.id
      record.session.debuggerAttached = false
      syncRecordFromTabs(record)

      await this.enforceWarmTabCap(sessionId, newTab.id, 1)
      this.emitChanged(record.session)

      try {
        await this.view.mountTab(record, newTab, targetUrl, {
          activate: true,
          preserveViewportOverride: false
        })
      } catch (err) {
        const superseded = record.tabSwitchSeq !== seq
        newTab.state = 'hibernated'
        newTab.view = null
        // Leaving a tab during its about:blank priming load ends the mount: keep the page to open.
        if (superseded) newTab.url = targetUrl
        syncRecordFromTabs(record)
        this.emitChanged(record.session)
        if (superseded) return toBrowserTabSnapshot(newTab)
        throw err
      }

      if (record.tabSwitchSeq !== seq) {
        if (record.activeTabId !== newTab.id) {
          this.view.disarmTabDebugger(record, newTab)
          this.view.hideTab(newTab)
          newTab.state = 'warm'
          syncRecordFromTabs(record)
          this.emitChanged(record.session)
        }
        return toBrowserTabSnapshot(newTab)
      }

      syncRecordFromTabs(record)
      this.emit('session:tab-switched', {
        sessionId,
        previousTabId,
        activeTabId: newTab.id
      })
      this.emit('session:navigated', {
        sessionId,
        tabId: newTab.id,
        url: newTab.url,
        canGoBack: newTab.canGoBack,
        canGoForward: newTab.canGoForward
      })
      this.emitChanged(record.session)
      await this.enforceWarmTabCap(sessionId, newTab.id)
      return toBrowserTabSnapshot(newTab)
    }

    // Background tab: keep hibernated immediately when cap allows only the active tab.
    record.tabs.push(newTab)
    if (cap <= 1) {
      newTab.state = 'hibernated'
      syncRecordFromTabs(record)
      this.emitChanged(record.session)
      return toBrowserTabSnapshot(newTab)
    }

    await this.enforceWarmTabCap(sessionId, record.activeTabId ?? undefined, 1)
    syncRecordFromTabs(record)
    this.emitChanged(record.session)

    await this.view.mountTab(record, newTab, targetUrl, { activate: false })
    syncRecordFromTabs(record)
    this.emitChanged(record.session)
    await this.enforceWarmTabCap(sessionId, record.activeTabId ?? undefined)
    return toBrowserTabSnapshot(newTab)
  }

  /**
   * Open an intercepted middle-click / `setWindowOpenHandler` http(s) link in a
   * new Browser tab, deduplicating double fires within 100 ms.
   */
  async openLinkInNewTab(
    sessionId: string,
    url: string,
    opts?: { activate?: boolean; disposition?: string }
  ): Promise<BrowserTab | null> {
    if (!isHttpUrl(url)) return null
    const record = this.records.get(sessionId)
    if (!record || record.session.kind === 'static' || record.session.status !== 'ready') {
      return null
    }
    const key = `${sessionId}::${url}`
    const now = Date.now()
    for (const [k, ts] of this.recentLinkOpens) {
      if (now - ts > LINK_OPEN_DEDUP_MS) this.recentLinkOpens.delete(k)
    }
    const last = this.recentLinkOpens.get(key)
    if (last !== undefined && now - last <= LINK_OPEN_DEDUP_MS) {
      return null
    }
    this.recentLinkOpens.set(key, now)

    safeRecordDiagnostic(
      'info',
      'browser:popup-blocked',
      'Redirected popup link to new Browser tab',
      {
        sessionId,
        url,
        disposition: opts?.disposition,
        openedInTab: true
      }
    )
    return this.createTab(sessionId, { url, activate: opts?.activate ?? false })
  }

  /** Switch focus to `tabId`, disarming the outgoing tab and restoring hibernated tabs lazily. */
  async switchTab(
    sessionId: string,
    tabId: string,
    opts?: { previousTabId?: string | null }
  ): Promise<BrowserTab> {
    const record = this.records.get(sessionId)
    if (!record) throw new Error(`[PreviewSessionManager.switchTab] no session id="${sessionId}"`)
    const nextTab = record.tabs.find((t) => t.id === tabId)
    if (!nextTab) {
      throw new Error(
        `[PreviewSessionManager.switchTab] no tab id="${tabId}" in session="${sessionId}"`
      )
    }

    if (record.session.status === 'sleeping') {
      record.activeTabId = nextTab.id
      nextTab.lastFocusedAt = Date.now()
      syncRecordFromTabs(record)
      await this.wake(sessionId)
      return toBrowserTabSnapshot(nextTab)
    }

    if (
      record.activeTabId === nextTab.id &&
      nextTab.view &&
      !nextTab.view.webContents.isDestroyed()
    ) {
      nextTab.lastFocusedAt = Date.now()
      nextTab.state = 'active'
      this.view.showTab(record, nextTab)
      syncRecordFromTabs(record)
      this.emitChanged(record.session)
      return toBrowserTabSnapshot(nextTab)
    }

    const seq = ++record.tabSwitchSeq
    const outgoing = getActiveTab(record)
    const previousTabId =
      opts?.previousTabId !== undefined ? opts.previousTabId : (outgoing?.id ?? null)

    if (outgoing && outgoing.id !== nextTab.id) {
      if (outgoing.view && !outgoing.view.webContents.isDestroyed()) {
        await this.view.captureTabScrollY(outgoing)
        if (record.tabSwitchSeq !== seq) return toBrowserTabSnapshot(nextTab)
        // Closed during the capture: mounting it now would leave a view no tab owns.
        if (!record.tabs.includes(nextTab)) return toBrowserTabSnapshot(nextTab)
        this.view.snapshotTabMetadata(outgoing)
        this.view.disarmTabDebugger(record, outgoing)
        this.view.hideTab(outgoing)
        outgoing.state = 'warm'
      } else {
        outgoing.state = 'hibernated'
      }
    }

    const wasHibernated =
      nextTab.state === 'hibernated' || !nextTab.view || nextTab.view.webContents.isDestroyed()
    record.activeTabId = nextTab.id
    nextTab.lastFocusedAt = Date.now()
    nextTab.state = 'active'
    record.viewportOverride = nextTab.viewportOverride
    record.session.url = nextTab.url

    if (wasHibernated) {
      record.view = null
      record.session.debuggerAttached = false
      syncRecordFromTabs(record)
      await this.enforceWarmTabCap(sessionId, nextTab.id, 1)
      if (record.tabSwitchSeq !== seq) return toBrowserTabSnapshot(nextTab)
      this.emitChanged(record.session)

      const url = nextTab.url || 'about:blank'
      try {
        await this.view.mountTab(record, nextTab, url, {
          activate: true,
          restoreScrollY: nextTab.scrollY,
          preserveViewportOverride: true
        })
      } catch (err) {
        const superseded = record.tabSwitchSeq !== seq
        nextTab.state = 'hibernated'
        nextTab.view = null
        if (superseded) nextTab.url = url
        syncRecordFromTabs(record)
        this.emitChanged(record.session)
        if (superseded) return toBrowserTabSnapshot(nextTab)
        safeRecordDiagnostic(
          'error',
          'browser:tab-restore-failed',
          'Failed to restore hibernated Browser tab',
          {
            sessionId,
            tabId: nextTab.id,
            error: (err as Error).message
          }
        )
        throw err
      }

      if (record.tabSwitchSeq !== seq) {
        if (record.activeTabId !== nextTab.id) {
          this.view.disarmTabDebugger(record, nextTab)
          this.view.hideTab(nextTab)
          nextTab.state = 'warm'
          syncRecordFromTabs(record)
          this.emitChanged(record.session)
        }
        return toBrowserTabSnapshot(nextTab)
      }

      safeRecordDiagnostic('info', 'browser:tab-restored', 'Restored hibernated Browser tab', {
        sessionId,
        tabId: nextTab.id,
        scrollY: nextTab.scrollY
      })
    } else {
      syncRecordFromTabs(record)
      this.view.showTab(record, nextTab)
      await this.view.armTabDebugger(record, nextTab, false, true)
      if (record.tabSwitchSeq !== seq) {
        if (record.activeTabId !== nextTab.id) {
          this.view.disarmTabDebugger(record, nextTab)
          this.view.hideTab(nextTab)
          nextTab.state = 'warm'
          syncRecordFromTabs(record)
          this.emitChanged(record.session)
        }
        return toBrowserTabSnapshot(nextTab)
      }
    }

    syncRecordFromTabs(record)
    this.emit('session:tab-switched', {
      sessionId,
      previousTabId,
      activeTabId: nextTab.id
    })
    this.emit('session:navigated', {
      sessionId,
      tabId: nextTab.id,
      url: nextTab.url,
      canGoBack: nextTab.canGoBack,
      canGoForward: nextTab.canGoForward
    })
    this.emitChanged(record.session)
    await this.enforceWarmTabCap(sessionId, nextTab.id)
    return toBrowserTabSnapshot(nextTab)
  }

  async closeTab(sessionId: string, tabId: string): Promise<void> {
    const record = this.records.get(sessionId)
    if (!record) return
    const idx = record.tabs.findIndex((t) => t.id === tabId)
    if (idx === -1) return

    if (record.tabs.length <= 1) {
      await this.stop(sessionId)
      return
    }

    const [removed] = record.tabs.splice(idx, 1)
    const wasActive = record.activeTabId === removed.id
    this.view.disposeTab(record, removed, { emitViewDisposed: false })

    if (!wasActive) {
      syncRecordFromTabs(record)
      this.emitChanged(record.session)
      return
    }

    const replacement = record.tabs[Math.min(idx, record.tabs.length - 1)]
    record.activeTabId = null
    record.view = null
    record.session.debuggerAttached = false
    syncRecordFromTabs(record)
    await this.switchTab(sessionId, replacement.id, { previousTabId: removed.id })
  }

  reorderTab(sessionId: string, tabId: string, toIndex: number): BrowserTab[] {
    const record = this.records.get(sessionId)
    if (!record) return []
    const fromIndex = record.tabs.findIndex((t) => t.id === tabId)
    if (fromIndex === -1) return record.session.tabs
    const clamped = Math.min(record.tabs.length - 1, Math.max(0, Math.round(toIndex)))
    if (fromIndex !== clamped) {
      const [tab] = record.tabs.splice(fromIndex, 1)
      record.tabs.splice(clamped, 0, tab)
      syncRecordFromTabs(record)
      this.emitChanged(record.session)
    }
    return record.session.tabs.map((t) => ({ ...t }))
  }

  /**
   * Hibernate least-recently-used warm tabs so live `WebContentsView`s never
   * exceed `browser.maxWarmTabs` (minus `reserveSlots` for an incoming mount).
   */
  async enforceWarmTabCap(
    sessionId: string,
    protectTabId?: string,
    reserveSlots = 0
  ): Promise<void> {
    const record = this.records.get(sessionId)
    if (!record || record.session.kind === 'static') return

    const maxWarmTabs = this.getMaxWarmTabs()
    const allowed = Math.max(reserveSlots > 0 ? 0 : 1, maxWarmTabs - reserveSlots)
    const liveTabs = (): InternalBrowserTab[] =>
      record.tabs.filter((t) => t.state !== 'hibernated' && t.view !== null)

    let changed = false
    while (liveTabs().length > allowed) {
      const candidates = record.tabs
        .filter(
          (t) =>
            t.state === 'warm' &&
            t.view !== null &&
            t.id !== record.activeTabId &&
            t.id !== protectTabId
        )
        .sort((a, b) => a.lastFocusedAt - b.lastFocusedAt)
      const victim = candidates[0]
      if (!victim) break

      await this.view.captureTabScrollY(victim)
      this.view.snapshotTabMetadata(victim)
      this.view.disposeTab(record, victim, { emitViewDisposed: false })
      victim.state = 'hibernated'
      victim.canGoBack = false
      victim.canGoForward = false
      changed = true

      safeRecordDiagnostic('info', 'browser:tab-hibernated', 'Hibernated inactive Browser tab', {
        sessionId,
        tabId: victim.id,
        liveCount: liveTabs().length,
        maxWarmTabs
      })
    }

    if (changed) {
      syncRecordFromTabs(record)
      this.emitChanged(record.session)
    }
  }

  list(): PreviewSession[] {
    return Array.from(this.records.values()).map((r) => r.session)
  }

  get(sessionId: string): PreviewSession | null {
    return this.records.get(sessionId)?.session ?? null
  }

  getRetainedScreenshot(sessionId: string): string | null {
    return this.records.get(sessionId)?.retainedScreenshotDataUri ?? null
  }

  getByWorktree(worktreeId: string): PreviewSession | null {
    for (const record of this.records.values()) {
      if (record.session.worktreeId === worktreeId) return record.session
    }
    return null
  }

  getLastFailure(sessionId: string): PreviewFailure | null {
    return this.records.get(sessionId)?.lastFailure ?? null
  }

  /**
   * True when the view exists and the renderer last reported it visible with a non-zero rectangle,
   * i.e. Chromium can paint it. A view nobody laid out sits at 0×0 and its screenshots hang.
   */
  hasSurface(sessionId: string): boolean {
    const record = this.records.get(sessionId)
    if (!record?.view || record.view.webContents.isDestroyed()) return false
    const b = record.lastBounds
    return record.lastVisible && !!b && b.width > 0 && b.height > 0
  }

  waitForSurface(sessionId: string, timeoutMs: number): Promise<boolean> {
    return this.waitFor(
      ['session:surface', 'session:changed'],
      () => this.hasSurface(sessionId),
      timeoutMs
    )
  }

  async waitForStartup(sessionId: string, timeoutMs: number): Promise<PreviewSession | null> {
    await this.waitFor(
      ['session:changed'],
      () => this.records.get(sessionId)?.session.status !== 'starting',
      timeoutMs
    )
    return this.get(sessionId)
  }

  private waitFor(events: string[], done: () => boolean, timeoutMs: number): Promise<boolean> {
    if (done()) return Promise.resolve(true)
    return new Promise((resolve) => {
      const check = (): void => {
        if (done()) finish(true)
      }
      const finish = (ok: boolean): void => {
        clearTimeout(timer)
        for (const e of events) this.off(e, check)
        resolve(ok)
      }
      const timer = setTimeout(() => finish(done()), Math.max(0, timeoutMs))
      for (const e of events) this.on(e, check)
    })
  }

  private settleSource(wc: WebContentsView['webContents'], busy?: () => boolean): SettleSource {
    const listen = (event: SettleEvent, listener: () => void): (() => void) => {
      if (wc.isDestroyed()) return () => {}
      switch (event) {
        case 'load': {
          wc.on('did-finish-load', listener)
          return () => {
            if (!wc.isDestroyed()) wc.off('did-finish-load', listener)
          }
        }
        case 'fail': {
          // Sub-frame failures (an ad iframe, a lazy chunk) don't mean the page failed — only fail on the
          // main frame.
          const onFail = (
            _event: unknown,
            _errorCode: number,
            _errorDescription: string,
            _validatedURL: string,
            isMainFrame: boolean
          ): void => {
            if (isMainFrame) listener()
          }
          wc.on('did-fail-load', onFail)
          return () => {
            if (!wc.isDestroyed()) wc.off('did-fail-load', onFail)
          }
        }
        case 'navStart': {
          const onStart = (details: { isMainFrame: boolean; isSameDocument: boolean }): void => {
            if (details.isMainFrame && !details.isSameDocument) listener()
          }
          wc.on('did-start-navigation', onStart)
          return () => {
            if (!wc.isDestroyed()) wc.off('did-start-navigation', onStart)
          }
        }
        case 'commit': {
          const onInPage = (_event: unknown, _url: string, isMainFrame: boolean): void => {
            if (isMainFrame) listener()
          }
          wc.on('dom-ready', listener)
          wc.on('did-navigate-in-page', onInPage)
          return () => {
            if (!wc.isDestroyed()) {
              wc.off('dom-ready', listener)
              wc.off('did-navigate-in-page', onInPage)
            }
          }
        }
      }
    }
    return {
      on: listen,
      probe: async (quietMs) => {
        if (wc.isDestroyed() || !wc.debugger.isAttached()) throw new Error('no debugger')
        const res = (await wc.debugger.sendCommand('Runtime.evaluate', {
          expression: settleProbeExpression(quietMs),
          awaitPromise: true,
          returnByValue: true
        })) as { exceptionDetails?: unknown }
        if (res?.exceptionDetails) throw new Error('settle probe threw')
      },
      busy
    }
  }

  private liveViewOrThrow(sessionId: string, op: string): InternalPreviewSessionRecord {
    const record = this.records.get(sessionId)
    if (!record) throw new Error(`[PreviewSessionManager.${op}] no session id="${sessionId}"`)
    const view = record.view
    if (!view || view.webContents.isDestroyed()) {
      throw new Error(`[PreviewSessionManager.${op}] session id="${sessionId}" has no live view`)
    }
    if (record.session.status !== 'ready') {
      throw new Error(
        `[PreviewSessionManager.${op}] session id="${sessionId}" is not ready (status="${record.session.status}")`
      )
    }
    return record
  }

  async navigate(
    sessionId: string,
    url: string,
    opts?: PreviewSettleOptions
  ): Promise<PreviewLoadResult> {
    const record = this.liveViewOrThrow(sessionId, 'navigate')
    const wc = record.view!.webContents
    const outcome = await settleOn(
      this.settleSource(wc, opts?.busy),
      () => {
        void wc.loadURL(url).catch(() => {
          // redirects/aborts reject here; the settle listeners decide the outcome
        })
      },
      {
        timeoutMs: opts?.timeoutMs ?? PREVIEW_NAV_TIMEOUT_MS,
        quietMs: opts?.quietMs,
        expectNavigation: true
      }
    )
    return this.loadResult(record, outcome, url)
  }

  async reload(sessionId: string, opts?: PreviewSettleOptions): Promise<PreviewLoadResult> {
    const record = this.liveViewOrThrow(sessionId, 'reload')
    const wc = record.view!.webContents
    const outcome = await settleOn(this.settleSource(wc, opts?.busy), () => wc.reload(), {
      timeoutMs: opts?.timeoutMs ?? PREVIEW_NAV_TIMEOUT_MS,
      quietMs: opts?.quietMs,
      expectNavigation: true
    })
    return this.loadResult(record, outcome, record.session.url ?? '')
  }

  goBack(sessionId: string): void {
    const record = this.liveViewOrThrow(sessionId, 'goBack')
    const history = record.view!.webContents.navigationHistory
    if (history.canGoBack()) history.goBack()
  }

  goForward(sessionId: string): void {
    const record = this.liveViewOrThrow(sessionId, 'goForward')
    const history = record.view!.webContents.navigationHistory
    if (history.canGoForward()) history.goForward()
  }

  private loadResult(
    record: InternalPreviewSessionRecord,
    outcome: SettleOutcome,
    fallbackUrl: string
  ): PreviewLoadResult {
    const wc = record.view?.webContents
    const live = !!wc && !wc.isDestroyed()
    const nextUrl = (live ? wc.getURL() : null) || record.session.url || fallbackUrl
    const nextTitle = live ? wc.getTitle() : ''
    const active = getActiveTab(record)
    if (active) {
      active.url = nextUrl
      if (nextTitle && nextTitle.trim()) active.title = nextTitle.trim()
      if (live) {
        active.canGoBack = wc.navigationHistory?.canGoBack() ?? false
        active.canGoForward = wc.navigationHistory?.canGoForward() ?? false
      }
      syncRecordFromTabs(record)
    } else {
      record.session.url = nextUrl
    }
    record.session.lastActiveAt = Date.now()
    this.emitChanged(record.session)
    return {
      url: record.session.url ?? fallbackUrl,
      ready: outcome.ready,
      errored: outcome.errored,
      settledBy: outcome.settledBy,
      title: nextTitle
    }
  }

  async settle(
    sessionId: string,
    opts: PreviewSettleOptions & { timeoutMs: number }
  ): Promise<SettleOutcome> {
    const record = this.liveViewOrThrow(sessionId, 'settle')
    return settleOn(this.settleSource(record.view!.webContents, opts.busy), () => {}, opts)
  }

  /**
   * Emulate a viewport size on the session's active tab (`kleron_preview_viewport`
   * and responsive toolbar), or clear it with `null`. Kept on the tab record so
   * debugger re-attaches, tab switches, and hibernation restores re-apply it.
   */
  async setViewportOverride(
    sessionId: string,
    override: PreviewViewportOverride | null,
    fitScale?: number
  ): Promise<void> {
    const record = this.liveViewOrThrow(sessionId, 'setViewportOverride')
    const dbg = record.view!.webContents.debugger
    if (!dbg.isAttached()) throw new Error('The preview debugger is not attached.')
    const active = getActiveTab(record)
    const normalized =
      override && ((override.width > 0 && override.height > 0) || override.deviceScaleFactor > 0)
        ? { ...override }
        : null
    if (normalized) {
      const nextFit =
        fitScale !== undefined
          ? Math.min(1, Math.max(0.1, fitScale))
          : isFixedViewport(normalized)
            ? (active?.viewportFitScale ?? 1)
            : 1
      await dbg.sendCommand(
        'Emulation.setDeviceMetricsOverride',
        buildDeviceMetricsOverrideParams(normalized, nextFit, this.view.getParentZoomFactor())
      )
      if (active) active.viewportFitScale = nextFit
    } else {
      await dbg.sendCommand('Emulation.clearDeviceMetricsOverride')
      if (active) active.viewportFitScale = 1
    }
    if (active) active.viewportOverride = normalized
    record.viewportOverride = normalized
    syncRecordFromTabs(record)
    this.emitChanged(record.session)
  }

  /**
   * Update only the zoom-to-fit scale of the active tab's fixed viewport
   * override while the panel resizes. Does not emit `session:changed` so
   * resize drags never trigger a renderer feedback loop.
   */
  async setViewportFitScale(sessionId: string, scale: number): Promise<void> {
    const record = this.records.get(sessionId)
    if (!record || record.session.status !== 'ready' || !record.view) return
    if (record.view.webContents.isDestroyed()) return
    const dbg = record.view.webContents.debugger
    if (!dbg.isAttached()) return
    const active = getActiveTab(record)
    if (!active?.viewportOverride || !isFixedViewport(active.viewportOverride)) return
    const clamped = Number.isFinite(scale) ? Math.min(1, Math.max(0.1, scale)) : 1
    if (Math.abs(active.viewportFitScale - clamped) < 0.002) return
    active.viewportFitScale = clamped
    await dbg.sendCommand(
      'Emulation.setDeviceMetricsOverride',
      buildDeviceMetricsOverrideParams(
        active.viewportOverride,
        clamped,
        this.view.getParentZoomFactor()
      )
    )
  }

  /** The active tab's current viewport emulation, or null when the page fills the panel. */
  getViewportOverride(sessionId: string): PreviewViewportOverride | null {
    const record = this.records.get(sessionId)
    if (!record) return null
    return getActiveTab(record)?.viewportOverride ?? record.viewportOverride ?? null
  }

  /** Read the live URL / title / status of the active tab without touching the page. */
  current(sessionId: string): {
    url: string | null
    title: string
    status: PreviewSession['status']
  } {
    const record = this.records.get(sessionId)
    if (!record) throw new Error(`[PreviewSessionManager.current] no session id="${sessionId}"`)
    const active = getActiveTab(record)
    const wc = record.view?.webContents
    const live = !!wc && !wc.isDestroyed()
    return {
      url: (live ? wc.getURL() : (active?.url ?? record.session.url)) || record.session.url,
      title: live ? wc.getTitle() : (active?.title ?? ''),
      status: record.session.status
    }
  }

  async capturePage(sessionId: string): Promise<string | null> {
    const record = this.records.get(sessionId)
    if (!record?.view || record.view.webContents.isDestroyed()) return null
    if (!record.view.webContents.debugger.isAttached()) return null
    if (record.session.status !== 'ready') return null

    // A hidden or zero-sized view has no live compositor surface: sending `Page.captureScreenshot`
    // to it can stall Chromium's compositor on rapid warm-space toggles. Return the last visible
    // retention frame instead.
    if (!record.lastVisible || !record.lastBounds?.width || !record.lastBounds.height) {
      return record.retainedScreenshotDataUri
    }
    const existing = this.pendingCaptures.get(sessionId)
    if (existing) return existing

    const view = record.view
    const capture: Promise<string | null> = (async (): Promise<string | null> => {
      let timer: NodeJS.Timeout | null = null
      try {
        const timeout = new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), 1500)
        })
        const shot = view.webContents.debugger
          .sendCommand('Page.captureScreenshot', { format: 'png' })
          .then((res) => {
            const data = (res as { data?: string } | null)?.data
            return data ? `data:image/png;base64,${data}` : null
          })
          .catch(() => {
            return null
          })
        return await Promise.race([shot, timeout])
      } finally {
        if (timer) clearTimeout(timer)
      }
    })().finally(() => {
      if (this.pendingCaptures.get(sessionId) === capture) {
        this.pendingCaptures.delete(sessionId)
      }
    })

    this.pendingCaptures.set(sessionId, capture)
    return capture
  }

  getActiveViewMetrics(sessionId: string): {
    bounds: Electron.Rectangle
    visible: boolean
    tabId: string | null
    pageUrl: string | null
  } | null {
    const record = this.records.get(sessionId)
    if (!record?.view || record.view.webContents.isDestroyed()) return null
    const active = getActiveTab(record)
    const wc = record.view.webContents
    return {
      bounds: record.view.getBounds(),
      visible: record.lastVisible,
      tabId: record.activeTabId ?? null,
      pageUrl: wc.getURL() || active?.url || record.session.url || null
    }
  }

  async captureViewFrame(
    sessionId: string,
    dipRect?: Electron.Rectangle
  ): Promise<Electron.NativeImage | null> {
    const record = this.records.get(sessionId)
    if (!record?.view || record.view.webContents.isDestroyed()) return null
    if (!record.lastVisible) return null
    const view = record.view
    const wc = view.webContents
    if (dipRect) {
      const bounds = view.getBounds()
      if (bounds.width <= 0 || bounds.height <= 0) return null
      const viewW = Math.max(1, Math.round(bounds.width))
      const viewH = Math.max(1, Math.round(bounds.height))
      const x = Math.min(viewW - 1, Math.max(0, Math.round(dipRect.x)))
      const y = Math.min(viewH - 1, Math.max(0, Math.round(dipRect.y)))
      const width = Math.min(viewW - x, Math.max(1, Math.round(dipRect.width)))
      const height = Math.min(viewH - y, Math.max(1, Math.round(dipRect.height)))
      const img = await wc.capturePage({ x, y, width, height })
      return img.isEmpty() ? null : img
    }
    const img = await wc.capturePage()
    return img.isEmpty() ? null : img
  }

  /**
   * Raw passthrough to webContents.debugger.sendCommand. Throws if the session has no view, the
   * view is destroyed, or the debugger is not attached. The renderer should wait for
   * session:changed with status ready before calling this.
   */
  async sendCommand<T = unknown>(sessionId: string, method: string, params?: object): Promise<T> {
    const record = this.records.get(sessionId)
    if (!record) {
      throw new Error(`[PreviewSessionManager.sendCommand] no session id="${sessionId}"`)
    }
    const view = record.view
    if (!view || view.webContents.isDestroyed()) {
      throw new Error(
        `[PreviewSessionManager.sendCommand] session id="${sessionId}" has no live view`
      )
    }
    if (!view.webContents.debugger.isAttached()) {
      throw new Error(
        `[PreviewSessionManager.sendCommand] session id="${sessionId}" debugger is not attached`
      )
    }
    record.session.lastActiveAt = Date.now()
    return view.webContents.debugger.sendCommand(method, params) as Promise<T>
  }

  onCdpEvent(sessionId: string, listener: (method: string, params: unknown) => void): () => void {
    const record = this.records.get(sessionId)
    if (!record) {
      throw new Error(`[PreviewSessionManager.onCdpEvent] no session id="${sessionId}"`)
    }
    record.cdpListeners.add(listener)
    return () => {
      record.cdpListeners.delete(listener)
    }
  }

  async enableDomain(sessionId: string, domain: string, owner: string): Promise<void> {
    const record = this.records.get(sessionId)
    if (!record) {
      throw new Error(`[PreviewSessionManager.enableDomain] no session id="${sessionId}"`)
    }
    if (!record.domainRefs.acquire(domain, owner)) return
    const view = record.view
    if (!view || view.webContents.isDestroyed() || !view.webContents.debugger.isAttached()) return
    const enabling = view.webContents.debugger.sendCommand(`${domain}.enable`)

    // Collected so an in-progress mount can wait for it before loading the page. The enable's own
    // rejection still reaches the caller through `await enabling` below.
    record.pendingEnables?.push(
      enabling.catch((err) => {
        previewDrop('PreviewSessionManager.ts:push', err)
        return undefined
      })
    )
    await enabling
  }

  /**
   * Release `owner`'s claim on a CDP domain. The domain is only disabled when no other consumer
   * still holds it, so closing the Insights panel can't blind the agent's readback. Best-effort:
   * never throws.
   */
  async disableDomain(sessionId: string, domain: string, owner: string): Promise<void> {
    const record = this.records.get(sessionId)
    if (!record || !record.domainRefs.release(domain, owner)) return
    const view = record.view
    if (!view || view.webContents.isDestroyed() || !view.webContents.debugger.isAttached()) return
    try {
      await view.webContents.debugger.sendCommand(`${domain}.disable`)
    } catch (err) {
      previewDrop('PreviewSessionManager.ts:sendCommand', err)
    }
  }

  emitHmrSignal(sessionId: string, signal: HmrSignal): void {
    this.emit('session:hmr-signal', { sessionId, signal })
  }

  onHmrSignal(sessionId: string, handler: (signal: HmrSignal) => void): () => void {
    const listener = (payload: { sessionId: string; signal: HmrSignal }): void => {
      if (payload.sessionId === sessionId) handler(payload.signal)
    }
    this.on('session:hmr-signal', listener)
    return () => {
      this.removeListener('session:hmr-signal', listener)
    }
  }

  setBounds(
    sessionId: string,
    bounds: { x: number; y: number; width: number; height: number }
  ): void {
    const record = this.records.get(sessionId)
    if (!record) return
    record.lastBounds = { ...bounds }
    this.emit('session:surface', { sessionId })
    this.view.applyBounds(record, bounds)
  }

  reapplyBounds(): void {
    this.view.reapplyBounds(this.records.values())
  }

  setVisible(sessionId: string, visible: boolean): void {
    const record = this.records.get(sessionId)
    if (!record) return
    const unchanged = record.lastVisible === visible
    record.lastVisible = visible
    if (!unchanged) this.emit('session:surface', { sessionId })

    // Skip redundant toggles: hiding a WebContentsView releases its compositor surface, and
    // re-showing it can leave the view blank until something forces a repaint.
    if (unchanged) return
    this.view.applyVisible(record, visible)
  }

  /**
   * Re-applied after every navigation, because Chromium restores its per-origin zoom on commit.
   * That leaks between sessions on the same host and overrides what the user picked.
   */
  setZoom(sessionId: string, factor: number): void {
    const record = this.records.get(sessionId)
    if (!record) return
    this.view.setZoom(record, factor)
  }

  private emitChanged(session: PreviewSession): void {
    // Emit a fresh shallow clone (with cloned tab entries) so subscribers can't mutate internal state.
    this.emit('session:changed', {
      ...session,
      tabs: session.tabs.map((t) => ({
        ...t,
        viewportOverride: t.viewportOverride ? { ...t.viewportOverride } : null
      }))
    })
  }
}

export function resolveShellForDevServer(): string {
  return getShellSpawnConfig().shell.path
}

let _instance: PreviewSessionManager | null = null
export function getPreviewSessionManager(): PreviewSessionManager {
  if (!_instance) _instance = new PreviewSessionManager()
  return _instance
}
