// Phase X — Preview Mode — PreviewSessionManager
import { recordDiagnostic } from '../diagnostics/record'
import { createRepeatCollapser, serializeError } from '@shared/diagnostics'
import { EventEmitter } from 'events'
import { randomUUID } from 'crypto'
import type { BrowserWindow, WebContentsView } from 'electron'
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
import { clampPreviewZoom } from '@shared/preview/preview'
import type {
  PreviewSession,
  ProjectSupport,
  CreatePreviewSessionOptions,
  PreviewFailure,
  HmrSignal
} from '@shared/preview/preview'
import { PreviewViewHost } from './PreviewViewHost'
import { PreviewServerLifecycle } from './PreviewServerLifecycle'
import {
  PREVIEW_NAV_TIMEOUT_MS,
  type InternalPreviewSessionRecord,
  type PreviewLoadResult,
  type PreviewSettleOptions,
  type PreviewViewportOverride
} from './previewSessionRecord'

const previewDrops = createRepeatCollapser(60_000)
function previewDrop(context: string, err?: unknown, data?: Record<string, unknown>): void {
  const { report, repeats } = previewDrops(context, Date.now())
  if (!report) return
  recordDiagnostic({
    level: 'debug',
    tag: 'preview:drop',
    msg: 'preview best-effort step failed',
    data: {
      context,
      ...data,
      ...(repeats ? { repeats } : {}),
      ...(err !== undefined ? { error: serializeError(err) } : {})
    }
  })
}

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

export class PreviewSessionManager extends EventEmitter {
  private records = new Map<string, InternalPreviewSessionRecord>()

  private readonly pendingCaptures = new Map<string, Promise<string | null>>()
  private readonly view = new PreviewViewHost({
    emit: (event, payload) => this.emit(event, payload),
    emitChanged: (session) => this.emitChanged(session),
    failSession: (record, failure) => this.lifecycle.failSession(record, failure)
  })
  private readonly lifecycle = new PreviewServerLifecycle(this.records, this.view, {
    emit: (event, payload) => this.emit(event, payload),
    emitChanged: (session) => this.emitChanged(session)
  })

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
        void wc.loadURL(url).catch(() => {})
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
    record.session.url = (live ? wc.getURL() : null) || record.session.url || fallbackUrl
    record.session.lastActiveAt = Date.now()
    this.emitChanged(record.session)
    return {
      url: record.session.url ?? fallbackUrl,
      ready: outcome.ready,
      errored: outcome.errored,
      settledBy: outcome.settledBy,
      title: live ? wc.getTitle() : ''
    }
  }

  async settle(
    sessionId: string,
    opts: PreviewSettleOptions & { timeoutMs: number }
  ): Promise<SettleOutcome> {
    const record = this.liveViewOrThrow(sessionId, 'settle')
    return settleOn(this.settleSource(record.view!.webContents, opts.busy), () => {}, opts)
  }

  async setViewportOverride(
    sessionId: string,
    override: PreviewViewportOverride | null
  ): Promise<void> {
    const record = this.liveViewOrThrow(sessionId, 'setViewportOverride')
    const dbg = record.view!.webContents.debugger
    if (!dbg.isAttached()) throw new Error('The preview debugger is not attached.')
    if (override) await dbg.sendCommand('Emulation.setDeviceMetricsOverride', override)
    else await dbg.sendCommand('Emulation.clearDeviceMetricsOverride')
    record.viewportOverride = override
  }

  getViewportOverride(sessionId: string): PreviewViewportOverride | null {
    return this.records.get(sessionId)?.viewportOverride ?? null
  }

  current(sessionId: string): {
    url: string | null
    title: string
    status: PreviewSession['status']
  } {
    const record = this.records.get(sessionId)
    if (!record) throw new Error(`[PreviewSessionManager.current] no session id="${sessionId}"`)
    const wc = record.view?.webContents
    const live = !!wc && !wc.isDestroyed()
    return {
      url: (live ? wc.getURL() : record.session.url) || record.session.url,
      title: live ? wc.getTitle() : '',
      status: record.session.status
    }
  }

  async capturePage(sessionId: string): Promise<string | null> {
    const record = this.records.get(sessionId)
    if (!record?.view || record.view.webContents.isDestroyed()) return null
    if (!record.view.webContents.debugger.isAttached()) return null
    if (record.session.status !== 'ready') return null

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

    record.pendingEnables?.push(
      enabling.catch((err) => {
        previewDrop('PreviewSessionManager.ts:push', err)
        return undefined
      })
    )
    await enabling
  }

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

    if (unchanged) return
    this.view.applyVisible(record, visible)
  }

  setZoom(sessionId: string, factor: number): void {
    const record = this.records.get(sessionId)
    if (!record) return
    this.view.setZoom(record, factor)
  }

  private emitChanged(session: PreviewSession): void {
    this.emit('session:changed', { ...session })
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
