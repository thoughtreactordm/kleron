// =============================================================================
// Phase X — Preview Mode — PreviewSessionManager
// =============================================================================
// The single authority for preview-session lifecycle across all worktrees.
// Per WS-A spec (resolved OQ#1, 2026-04-09) all Preview Mode main-process
// code lives under src/main/preview/.
//
// The public facade: create, queries, agent waits and navigation, the CDP
// escape hatch and the HMR bus live here. The session state machine (start /
// stop / sleep / wake, dev-server runs) is PreviewServerLifecycle; the
// embedded WebContentsView (mount, listeners, debugger arm, bounds, zoom,
// teardown) is PreviewViewHost; retention frames are previewRetention.
//
// Reference: WS-A — Preview Session Layer §Architecture, §Lifecycle invariants.
// =============================================================================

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

export type {
  DebuggerAttachedEvent,
  PreviewLoadResult,
  PreviewSettleOptions,
  PreviewViewportOverride
} from './previewSessionRecord'

/** Default permissive support descriptor used when caller doesn't supply one. */
const DEFAULT_PROJECT_SUPPORT: ProjectSupport = {
  framework: 'unknown',
  previewable: 'unknown',
  reason: 'No support detection performed (skeleton default)',
  devCommand: null
}

/**
 * Owns all preview sessions in the main process. One instance is constructed
 * at app startup; downstream code holds a reference and calls into it.
 *
 * The class extends EventEmitter so consumers can subscribe to lifecycle
 * events (`session:changed`, `session:url-detected`, `session:failed`,
 * `session:crashed`) per the WS-A spec, plus the CDP lifecycle added by
 * WS18-10: `session:debugger-attached` (DebuggerAttachedEvent, emitted before
 * the first `loadURL` and on every re-attach), `session:navigated`
 * ({ sessionId, url, canGoBack, canGoForward } on each main-frame navigation) and
 * `session:view-disposed` ({ sessionId } when the view is torn down). WS18-7
 * adds `session:surface` ({ sessionId } when the renderer reports new bounds or
 * visibility), which the agent waits key off.
 */
export class PreviewSessionManager extends EventEmitter {
  private records = new Map<string, InternalPreviewSessionRecord>()
  /** In-flight `capturePage` promises per session, to prevent stacked CDP captures. */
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

  /**
   * Inject the BrowserWindow whose `contentView` will host the preview's
   * `WebContentsView`. Per WS-A §Architecture, this is passed in (not grabbed
   * globally) so the manager has no implicit dependency on app singletons.
   * Called once at startup, before any session is started.
   */
  attachWindow(window: BrowserWindow): void {
    this.view.attachWindow(window)
  }

  // ---------------------------------------------------------------------------
  // Detection — owned by "Implement supported-project detection" card
  // ---------------------------------------------------------------------------

  detectSupport(projectRoot: string): Promise<ProjectSupport> {
    return detectSupportFn(projectRoot)
  }

  // ---------------------------------------------------------------------------
  // Lifecycle — create / start / stop owned by THIS bundle
  // ---------------------------------------------------------------------------

  /**
   * Create a session in the `idle` state. Spec interface accepts only
   * `worktreeId`; the skeleton extends it to also take projectRoot and
   * devCommand directly so it can land before the auto-detection card.
   * The detection card will wrap this with a worktree-lookup function.
   *
   * `kind` defaults to `dev-server`. For `kind: 'static'` (WS14-4) there is no
   * worktree, projectRoot, or dev command — the session mounts `staticUrl`
   * directly and worktreeId/projectRoot are left null. A `dev-server` session
   * given a `staticUrl` is a manual-URL session (WS18-12 G1): it keeps its
   * projectRoot but mounts that URL instead of running a command.
   */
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

  /**
   * Spawn the worktree's dev server through the existing PTY service as a new
   * run (D8), attach the URL detector, transition idle → starting → ready on
   * first localhost match; static and manual-URL sessions mount their URL
   * directly. Returns the session snapshot at the moment start() returns
   * (typically still `starting`). See PreviewServerLifecycle.start.
   */
  start(sessionId: string): Promise<PreviewSession> {
    return this.lifecycle.start(sessionId)
  }

  /** Tear down a session. Idempotent; see PreviewServerLifecycle.stop for the ordering. */
  stop(sessionId: string): Promise<void> {
    return this.lifecycle.stop(sessionId)
  }

  /** Stop + start, preserving the session id (resolved OQ#5). */
  restart(sessionId: string): Promise<PreviewSession> {
    return this.lifecycle.restart(sessionId)
  }

  /** Stop every active session (window close, before-quit). Idempotent. */
  stopAll(): Promise<void> {
    return this.lifecycle.stopAll()
  }

  /** Stop any session whose `projectRoot` matches (a worktree being removed). */
  stopByProjectRoot(projectRoot: string): Promise<void> {
    return this.lifecycle.stopByProjectRoot(projectRoot)
  }

  /** Stop every dev-server session outside `roots` (the window's workspace changed, C6). */
  stopDevServersOutside(roots: readonly string[]): Promise<void> {
    return this.lifecycle.stopDevServersOutside(roots)
  }

  /** Put a `ready` session to sleep: view gone, dev server kept. Idempotent. */
  sleep(sessionId: string): Promise<void> {
    return this.lifecycle.sleep(sessionId)
  }

  /** Remount a sleeping session's view without restarting its dev server. */
  wake(sessionId: string): Promise<PreviewSession> {
    return this.lifecycle.wake(sessionId)
  }

  // ---------------------------------------------------------------------------
  // Queries
  // ---------------------------------------------------------------------------

  list(): PreviewSession[] {
    return Array.from(this.records.values()).map((r) => r.session)
  }

  get(sessionId: string): PreviewSession | null {
    return this.records.get(sessionId)?.session ?? null
  }

  /** The last known good frame from the retention loop (JPEG data URI), if any. */
  getRetainedScreenshot(sessionId: string): string | null {
    return this.records.get(sessionId)?.retainedScreenshotDataUri ?? null
  }

  getByWorktree(worktreeId: string): PreviewSession | null {
    for (const record of this.records.values()) {
      if (record.session.worktreeId === worktreeId) return record.session
    }
    return null
  }

  /** Why the session last failed, or null. */
  getLastFailure(sessionId: string): PreviewFailure | null {
    return this.records.get(sessionId)?.lastFailure ?? null
  }

  // ---------------------------------------------------------------------------
  // Agent waits (WS18-7)
  // ---------------------------------------------------------------------------

  /**
   * True when the view exists and the renderer last reported it visible with a
   * non-zero rectangle, i.e. Chromium can paint it. A view nobody laid out sits
   * at 0×0 and its screenshots hang.
   */
  hasSurface(sessionId: string): boolean {
    const record = this.records.get(sessionId)
    if (!record?.view || record.view.webContents.isDestroyed()) return false
    const b = record.lastBounds
    return record.lastVisible && !!b && b.width > 0 && b.height > 0
  }

  /**
   * Resolve true once the session has a paintable surface (see hasSurface),
   * false at the timeout. Relies on the renderer reporting visibility honestly
   * (WS18-9), so a hidden or popped-out panel times out instead of lying.
   */
  waitForSurface(sessionId: string, timeoutMs: number): Promise<boolean> {
    return this.waitFor(
      ['session:surface', 'session:changed'],
      () => this.hasSurface(sessionId),
      timeoutMs
    )
  }

  /**
   * Resolve once the session has left `starting` (ready, crashed, …) or the
   * timeout passes, with its status at that point.
   */
  async waitForStartup(sessionId: string, timeoutMs: number): Promise<PreviewSession | null> {
    await this.waitFor(
      ['session:changed'],
      () => this.records.get(sessionId)?.session.status !== 'starting',
      timeoutMs
    )
    return this.get(sessionId)
  }

  /** Re-check `done` on each of `events` until it holds or `timeoutMs` passes. */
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

  // ---------------------------------------------------------------------------
  // Agent-driven navigation (WS18-2)
  // ---------------------------------------------------------------------------
  //
  // Navigation uses Electron's native `webContents.loadURL` / `reload` (the same
  // primitive `mountSessionView` uses), not CDP `Page.navigate`. Every wait —
  // navigate, reload and the post-action settle — goes through one mechanism,
  // `settleOn` (previewSettle): load, or DOM quiet plus the next paint, with a
  // bounded timeout so a wedged SPA returns a truthful `ready: false` rather
  // than blocking forever.
  //
  // The ORIGIN boundary is NOT enforced here — callers pass an already-resolved,
  // origin-checked absolute URL (see previewOrigin.resolvePreviewNavigation). The
  // manager only performs a load on a live, ready session.

  /** Adapt a view's WebContents events and debugger to the electron-free settle. */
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
          // Sub-frame failures (an ad iframe, a lazy chunk) don't mean the page
          // failed — only fail on the main frame.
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

  /** Navigate the session's view to an already-resolved, same-origin absolute URL. */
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
        // loadURL rejects on client-side redirects / aborts; the load-event
        // listeners decide the real outcome, so the rejection is swallowed.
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

  /** Reload the session's current page. */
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

  /** Navigate backward in the session's native navigation history if possible. */
  goBack(sessionId: string): void {
    const record = this.liveViewOrThrow(sessionId, 'goBack')
    const history = record.view!.webContents.navigationHistory
    if (history.canGoBack()) history.goBack()
  }

  /** Navigate forward in the session's native navigation history if possible. */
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

  /**
   * Bounded post-action settle for agent input and screenshots (WS18-4,
   * WS18-13). The same `settleOn` as navigate/reload with a no-op trigger: if
   * the input the caller just dispatched navigated the page, this resolves when
   * the new page loads (or goes quiet); otherwise as soon as the DOM is quiet
   * and painted. One mechanism, not a second wait primitive. The caller
   * dispatches first, then awaits this, so an immediate follow-up screenshot
   * sees the result.
   */
  async settle(
    sessionId: string,
    opts: PreviewSettleOptions & { timeoutMs: number }
  ): Promise<SettleOutcome> {
    const record = this.liveViewOrThrow(sessionId, 'settle')
    return settleOn(this.settleSource(record.view!.webContents, opts.busy), () => {}, opts)
  }

  /**
   * Emulate a viewport size on the session's page (kleron_preview_viewport), or
   * clear it with `null`. Kept on the record so a debugger re-attach re-applies
   * it instead of silently snapping back to the panel size.
   */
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

  /** The agent's current viewport emulation, or null when the page fills the panel. */
  getViewportOverride(sessionId: string): PreviewViewportOverride | null {
    return this.records.get(sessionId)?.viewportOverride ?? null
  }

  /** Read the live URL / title / status without touching the page. */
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

  // ---------------------------------------------------------------------------
  // On-demand screenshot (screen-swap composable)
  // ---------------------------------------------------------------------------

  async capturePage(sessionId: string): Promise<string | null> {
    const record = this.records.get(sessionId)
    if (!record?.view || record.view.webContents.isDestroyed()) return null
    if (!record.view.webContents.debugger.isAttached()) return null
    if (record.session.status !== 'ready') return null
    // A hidden or zero-sized view has no live compositor surface: sending
    // `Page.captureScreenshot` to it can stall Chromium's compositor on rapid
    // warm-space toggles. Return the last visible retention frame instead.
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
            // debugger detached or page gone mid-capture; the thumbnail is optional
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

  // ---------------------------------------------------------------------------
  // CDP escape hatch
  // ---------------------------------------------------------------------------

  /**
   * Raw passthrough to `webContents.debugger.sendCommand`. WS-C will build
   * typed wrappers (`preview:inspect:*`) on top; WS-A only owns the primitive.
   *
   * Throws if the session has no view, the view has been destroyed, or the
   * debugger isn't attached. The renderer is expected to wait for
   * `session:changed` → status === 'ready' before calling this.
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

  /**
   * Subscribe to CDP protocol events emitted by the session's attached
   * debugger. Fills the WS-C contract gap ("a `navigated` / `hmr` / picker
   * event source") with the narrowest possible surface: a single listener
   * that receives every `(method, params)` the debugger forwards, plus an
   * unsubscribe function.
   *
   * WS-C's element picker uses this to listen for
   * `Overlay.inspectNodeRequested` / `Overlay.nodeHighlightRequested`; WS-E's
   * insights strip can layer its own consumer on top later.
   *
   * The subscription lives on the session, not the current view: it keeps
   * receiving events across debugger re-attaches, reloads and remounts until
   * unsubscribed, so consumers never have to resubscribe (D10). Pair it with
   * `enableDomain` so the events actually flow. Throws only for an unknown
   * session.
   */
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

  /**
   * Claim a CDP domain (`'Runtime'`, `'Network'`, `'DOM'`, …) for `owner` on
   * this session. The first claim sends `<domain>.enable`; the claim then
   * outlives the debugger, and every (re-)attach re-enables all claimed
   * domains before consumers hear about it. Safe to call before the view
   * exists: the domain is enabled on the first attach, ahead of `loadURL`.
   * Rejects if the enable itself fails.
   */
  async enableDomain(sessionId: string, domain: string, owner: string): Promise<void> {
    const record = this.records.get(sessionId)
    if (!record) {
      throw new Error(`[PreviewSessionManager.enableDomain] no session id="${sessionId}"`)
    }
    if (!record.domainRefs.acquire(domain, owner)) return
    const view = record.view
    if (!view || view.webContents.isDestroyed() || !view.webContents.debugger.isAttached()) return
    const enabling = view.webContents.debugger.sendCommand(`${domain}.enable`)
    // Collected so an in-progress mount can wait for it before loading the page.
    // The enable's own rejection still reaches the caller through `await enabling` below.
    record.pendingEnables?.push(enabling.catch(() => undefined)) // waiters only need it settled
    await enabling
  }

  /**
   * Release `owner`'s claim on a CDP domain. The domain is only disabled when
   * no other consumer still holds it, so closing the Insights panel can't
   * blind the agent's readback. Best-effort: never throws.
   */
  async disableDomain(sessionId: string, domain: string, owner: string): Promise<void> {
    const record = this.records.get(sessionId)
    if (!record || !record.domainRefs.release(domain, owner)) return
    const view = record.view
    if (!view || view.webContents.isDestroyed() || !view.webContents.debugger.isAttached()) return
    try {
      await view.webContents.debugger.sendCommand(`${domain}.disable`)
    } catch {
      // Session going away — nothing to disable.
    }
  }

  // ---------------------------------------------------------------------------
  // HMR signal bus (WS-A writes, WS-D reads)
  // ---------------------------------------------------------------------------

  /**
   * Called by WS-A's Vite HMR websocket tap when it receives and normalizes a
   * Vite HMR event for `sessionId`. WS-D's HmrWatcher subscribes via
   * `onHmrSignal` to receive these.
   */
  emitHmrSignal(sessionId: string, signal: HmrSignal): void {
    this.emit('session:hmr-signal', { sessionId, signal })
  }

  /**
   * Subscribe to HMR signals for a specific session. Returns an unsubscribe
   * function. Called by WS-D's `hmrWatcher` during the `awaiting-hmr` state.
   */
  onHmrSignal(sessionId: string, handler: (signal: HmrSignal) => void): () => void {
    const listener = (payload: { sessionId: string; signal: HmrSignal }): void => {
      if (payload.sessionId === sessionId) handler(payload.signal)
    }
    this.on('session:hmr-signal', listener)
    return () => {
      this.removeListener('session:hmr-signal', listener)
    }
  }

  // ---------------------------------------------------------------------------
  // Mount surface — bounds + visibility for the embedded view
  // ---------------------------------------------------------------------------

  /**
   * Reposition / resize the embedded view. Called from the renderer's
   * overlay tracker (useNativeViewOverlay) whenever the panel's rectangle
   * changes: resize, sash drag, tab switch, a neighbouring group closing.
   *
   * Bounds are cached on the record so that a session whose URL has not yet
   * been detected can still receive bounds-update calls; the cached value is
   * applied at mount time.
   */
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

  /**
   * Re-place every mounted view from its last reported rect. Called when the
   * host zoom changes: a panel whose CSS-px rect did not move still has new
   * window coordinates, and the renderer dedupes unchanged rects.
   */
  reapplyBounds(): void {
    this.view.reapplyBounds(this.records.values())
  }

  /**
   * Show / hide the embedded view without unmounting it: the panel is a
   * background tab, collapsed, under a menu or modal, or closed. The dev-server
   * PTY and the CDP attach survive.
   */
  setVisible(sessionId: string, visible: boolean): void {
    const record = this.records.get(sessionId)
    if (!record) return
    const unchanged = record.lastVisible === visible
    record.lastVisible = visible
    if (!unchanged) this.emit('session:surface', { sessionId })
    // Redundant toggles are not free: hiding a WebContentsView releases its
    // compositor surface, and re-showing it can leave the view blank until
    // something forces a repaint. A resize that pushes the same value on every
    // frame must not put the view through that.
    if (unchanged) return
    this.view.applyVisible(record, visible)
  }

  /**
   * Set the embedded page's zoom (1 = 100%). The session record is the source
   * of truth: the factor is re-applied after every navigation because Chromium
   * otherwise restores its per-origin persisted zoom level on commit, which
   * (a) leaks between sessions on the same host and (b) silently overrides
   * whatever the user picked. Emits `session:changed` so the toolbar label and
   * any other mirror of the session stay in sync.
   */
  setZoom(sessionId: string, factor: number): void {
    const record = this.records.get(sessionId)
    if (!record) return
    this.view.setZoom(record, factor)
  }

  private emitChanged(session: PreviewSession): void {
    // Emit a fresh shallow clone so subscribers can't mutate internal state
    this.emit('session:changed', { ...session })
  }
}

/** Compatibility wrapper for older callers that need the dev-server shell path. */
export function resolveShellForDevServer(): string {
  return getShellSpawnConfig().shell.path
}

/** Singleton — constructed lazily so tests can substitute their own instance. */
let _instance: PreviewSessionManager | null = null
export function getPreviewSessionManager(): PreviewSessionManager {
  if (!_instance) _instance = new PreviewSessionManager()
  return _instance
}
