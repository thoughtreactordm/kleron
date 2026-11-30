// =============================================================================
// Phase X — Preview Mode — PreviewSessionManager
// =============================================================================
// The single authority for preview-session lifecycle across all worktrees.
// Per WS-A spec (resolved OQ#1, 2026-04-09) all Preview Mode main-process
// code lives under src/main/preview/.
//
// Owns create / start / stop / sleep / wake, the per-session WebContentsView
// and its CDP attach. Each dev-server start() is a run (devServerRun.ts): a
// PTY, a URL detector and a watchdog whose callbacks are ignored once a newer
// run or a stop has superseded them (WS18-8 D8).
//
// Reference: WS-A — Preview Session Layer §Architecture, §Lifecycle invariants.
// =============================================================================

import { isPrimaryModifier } from '@shared/platform'
import path from 'node:path'
import { EventEmitter } from 'events'
import { randomUUID } from 'crypto'
import type { IPty } from 'node-pty'
import { BrowserWindow, WebContentsView } from 'electron'
import { ptyRegistry } from '../services/ptyRegistry'
import { currentWindowChrome } from '../window/windowTheme'
import { getShellSpawnConfig } from '../services/shells'
import { spawnPty } from '../platform/ptyHelper'
import { DevServerRun } from './devServerRun'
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
  normalizeManualPreviewUrl,
  stepPreviewZoom
} from '@shared/preview/preview'
import type {
  PreviewSession,
  ProjectSupport,
  CreatePreviewSessionOptions,
  PreviewFailure,
  HmrSignal
} from '@shared/preview/preview'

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

/** How long to wait for a localhost URL after PTY spawn before giving up. */
const URL_DETECTION_TIMEOUT_MS = 30_000
/** Bounded wait for an agent-driven navigate/reload to finish loading (WS18-2). */
const PREVIEW_NAV_TIMEOUT_MS = 15_000
/** Renderer crashes inside the window that mark the session crashed (C8). */
const RENDER_CRASH_LIMIT = 3
const RENDER_CRASH_WINDOW_MS = 30_000
/** Chromium's net::ERR_CONNECTION_REFUSED: nothing is listening at the address. */
const ERR_CONNECTION_REFUSED = -102
/** Cap on each CDP domain enable while arming a debugger; the mount must not hang on one. */
const ARM_ENABLE_TIMEOUT_MS = 3_000

/** Chromium's net::ERR_ABORTED: the load was replaced by another navigation. */
const ERR_ABORTED = -3

/** True when `loadURL` rejected because another navigation replaced it. */
function isAbortedLoad(err: unknown): boolean {
  const e = err as { errno?: number; code?: string; message?: string }
  return e?.errno === ERR_ABORTED || e?.code === 'ERR_ABORTED'
}

/**
 * After an aborted first load, wait for the navigation that replaced it.
 * Resolves when it finishes, or after `timeoutMs` (a slow page is still a
 * page). Rejects, in `loadURL`'s wording, if it fails on the main frame.
 */
function waitForReplacementLoad(
  wc: WebContentsView['webContents'],
  timeoutMs: number
): Promise<void> {
  if (!wc.isLoading()) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const done = (err?: Error): void => {
      clearTimeout(timer)
      wc.off('did-finish-load', onFinish)
      wc.off('did-fail-load', onFail)
      if (err) reject(err)
      else resolve()
    }
    const onFinish = (): void => done()
    const onFail = (
      _event: unknown,
      errorCode: number,
      errorDescription: string,
      validatedURL: string,
      isMainFrame: boolean
    ): void => {
      // Yet another replacement (a second reload) keeps us waiting.
      if (!isMainFrame || errorCode === ERR_ABORTED) return
      done(
        new Error(`loadURL failed: ${errorDescription} (${errorCode}) loading '${validatedURL}'`)
      )
    }
    const timer = setTimeout(() => done(), timeoutMs)
    wc.on('did-finish-load', onFinish)
    wc.on('did-fail-load', onFail)
  })
}

/** Reject with `${what} timed out` if `promise` hasn't settled within `ms`. */
function boundedWait<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/**
 * Interval between automatic `Page.captureScreenshot` calls while a session is
 * in the `ready` state. The most-recent screenshot is retained as
 * `retainedScreenshotDataUri` so that the BUILD crashed state can render the last
 * known good view of the user's app after the dev server dies. Tuned
 * conservatively — the CDP screenshot round-trip is ~50ms and we don't need
 * high fidelity here; this is a retention buffer, not a live feed.
 */
const SCREENSHOT_CAPTURE_INTERVAL_MS = 5_000

/** Default permissive support descriptor used when caller doesn't supply one. */
const DEFAULT_PROJECT_SUPPORT: ProjectSupport = {
  mode: 'preview-only',
  framework: 'unknown',
  bundler: 'unknown',
  previewable: 'unknown',
  reason: 'No support detection performed (skeleton default)',
  devCommand: null,
  capabilities: {
    picker: false,
    liveEdit: false,
    insights: true,
    playwrightSuite: true,
    playwrightLiveAssertion: true,
    detachedDevtools: true
  },
  tailwindPresent: false
}

interface InternalPreviewSessionRecord {
  session: PreviewSession
  /**
   * Bumped by every dev-server start(). Callbacks from an earlier run (PTY
   * exit, URL detection, mount) compare against it and do nothing (D8).
   */
  runId: number
  /** The current dev-server run (PTY + detector + watchdog), or null. */
  run: DevServerRun<IPty> | null
  /** Recent `render-process-gone` times, for the reload cap (C8). */
  renderCrashes: number[]
  /**
   * The WebContentsView hosting the user's dev server. Lazily created the
   * first time the session reaches `ready` (URL detected). Null until then,
   * and after the view has been torn down.
   */
  view: WebContentsView | null
  /**
   * Last bounds requested by the renderer. Cached so that a session created
   * before the canvas region has measured itself can still mount at the
   * correct size as soon as bounds arrive.
   */
  lastBounds: { x: number; y: number; width: number; height: number } | null
  /** Last visibility requested by the renderer. Defaults to true. */
  lastVisible: boolean
  /**
   * Interval handle for the automatic last-screenshot capture loop, set while
   * the session is in `ready` state and cleared on any transition out of it.
   * Null when no capture is active.
   */
  screenshotInterval: NodeJS.Timeout | null
  /**
   * Last known good frame (JPEG data URI) from the retention loop, kept across
   * crashes. Main-only: it never rides `session:changed`, which would clone
   * and ship the whole JPEG to the renderer on every capture.
   */
  retainedScreenshotDataUri: string | null
  /**
   * Guard against concurrent stop() calls. When true, a stop() is already
   * in-flight for this record — re-entrant calls return immediately. This
   * prevents double-teardown when both `mainWindow.on('close')` and
   * `app.on('before-quit')` fire in sequence, or when stop() is called
   * explicitly while a worktree-closing event races with app quit.
   */
  stopping: boolean
  /** Custom working directory from build config. Falls back to session.projectRoot. */
  customCwd: string | null
  /** Custom env vars from build config. Merged with process.env at spawn time. */
  customEnv: Record<string, string> | null
  /**
   * Electron session partition for `static` sessions (e.g. `artifact:<id>`).
   * Applied to the WebContentsView's webPreferences at mount time so the view
   * gets an isolated cookie / storage jar. Null for `dev-server` sessions,
   * which share the default session. Persists across restart()/wake() so the
   * view always remounts on the same partition.
   */
  partition: string | null
  /**
   * CDP event subscribers (onCdpEvent). Held on the record, not the view, so
   * they survive debugger re-attaches and view remounts (WS18-10 D10).
   */
  cdpListeners: Set<(method: string, params: unknown) => void>
  /** Which consumer owns which CDP domain; re-enabled on every attach. */
  domainRefs: CdpDomainRefs
  /** Bumped on every debugger attach, including re-attaches. */
  debuggerEpoch: number
  /**
   * Domain enables started by consumers while an attach is being armed; null
   * outside an arm. The mount awaits them so first-document events are
   * captured before `loadURL`.
   */
  pendingEnables: Promise<unknown>[] | null
  /** Why the session last failed (failSession), for the agent tools' errors. Cleared on start. */
  lastFailure: PreviewFailure | null
  /** Agent viewport emulation (kleron_preview_viewport); re-applied on every attach. */
  viewportOverride: PreviewViewportOverride | null
}

/** `Emulation.setDeviceMetricsOverride` params an agent set (WS18-13). */
export interface PreviewViewportOverride {
  width: number
  height: number
  deviceScaleFactor: number
  mobile: boolean
}

/** What navigate / reload report back to the agent tools. */
export interface PreviewLoadResult {
  url: string
  ready: boolean
  errored: boolean
  /** What ended the wait: a load, DOM quiet plus paint, a failed load, or the timeout. */
  settledBy: SettleOutcome['settledBy']
  title: string
}

/** Options for the shared settle behind navigate / reload / settle (WS18-13). */
export interface PreviewSettleOptions {
  timeoutMs?: number
  /** DOM-quiet window; see previewSettle. */
  quietMs?: number
  /** True while the page has requests in flight (readback's networkBusy). */
  busy?: () => boolean
}

/** Payload of `session:debugger-attached`. */
export interface DebuggerAttachedEvent {
  sessionId: string
  epoch: number
  /** True for the first attach of a newly mounted view (a fresh page context). */
  freshView: boolean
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
 * ({ sessionId, url } on each main-frame navigation) and
 * `session:view-disposed` ({ sessionId } when the view is torn down). WS18-7
 * adds `session:surface` ({ sessionId } when the renderer reports new bounds or
 * visibility), which the agent waits key off.
 */
export class PreviewSessionManager extends EventEmitter {
  private records = new Map<string, InternalPreviewSessionRecord>()
  /**
   * Parent window the embedded `WebContentsView`s attach into. Injected from
   * src/main/index.ts after the main `BrowserWindow` is created. Null until
   * then, in which case mount calls fail loudly so we never silently lose a
   * preview into the void.
   */
  private parentWindow: BrowserWindow | null = null

  /**
   * Inject the BrowserWindow whose `contentView` will host the preview's
   * `WebContentsView`. Per WS-A §Architecture, this is passed in (not grabbed
   * globally) so the manager has no implicit dependency on app singletons.
   * Called once at startup, before any session is started.
   */
  attachWindow(window: BrowserWindow): void {
    this.parentWindow = window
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
    if (kind === 'dev-server' && opts.projectRoot) this.pruneStopped(opts.projectRoot)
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
   * Drop a root's `stopped` dev-server records (C7). They are fully torn down,
   * and left in place they pile up: every config switch stops one session and
   * creates another.
   */
  private pruneStopped(projectRoot: string): void {
    for (const [id, record] of this.records) {
      const { session } = record
      if (session.kind !== 'dev-server' || session.projectRoot !== projectRoot) continue
      if (session.status === 'stopped' && !record.stopping) this.records.delete(id)
    }
  }

  /**
   * Spawn the worktree's dev server through the existing PTY service as a new
   * run (D8), attach the URL detector, transition idle → starting → ready on
   * first localhost match. If no URL appears within URL_DETECTION_TIMEOUT_MS,
   * the run's dev server is killed and the session fails with
   * `url-not-detected`.
   *
   * Returns the up-to-date session snapshot at the moment start() returns
   * (typically still `starting` — the transition to `ready` happens
   * asynchronously when the URL is detected and is broadcast via events).
   */
  async start(sessionId: string): Promise<PreviewSession> {
    const record = this.records.get(sessionId)
    if (!record) {
      throw new Error(`[PreviewSessionManager.start] no session with id="${sessionId}"`)
    }
    const { session } = record

    if (session.status !== 'idle' && session.status !== 'stopped' && session.status !== 'crashed') {
      // Already running or in flight — return current snapshot
      return session
    }

    // Static and manual-URL sessions have no dev server: skip PTY spawn,
    // custom-cwd resolution, and URL detection entirely. Mount the view
    // directly at the pre-known URL.
    if (session.kind === 'static' || session.staticUrl) {
      return this.startStatic(record)
    }

    const devCommand = session.projectSupport.devCommand
    if (!devCommand || devCommand.trim().length === 0) {
      this.failSession(record, {
        reason: 'no-dev-command',
        message:
          'No preview command is set for this folder. Add one in Settings → Preview, or enter ' +
          'the URL of a server that is already running.'
      })
      return session
    }

    // Dev-server sessions always carry a projectRoot (the PTY's cwd). It's typed
    // nullable only because `static` sessions leave it null; narrow it here.
    const projectRoot = session.projectRoot
    if (!projectRoot) {
      this.failSession(record, {
        reason: 'spawn-error',
        message: 'Dev-server preview session created without a projectRoot.'
      })
      return session
    }

    session.status = 'starting'
    session.url = null
    session.lastErrorLog = null
    session.lastActiveAt = Date.now()
    record.lastFailure = null
    this.emitChanged(session)

    // Spawn through node-pty using the same shell + args shape as the
    // terminal:spawn IPC handler. Registered in the shared ptyRegistry so the
    // global before-quit / window-close cleanup loops in src/main/index.ts
    // tear it down for free.
    const shellConfig = getShellSpawnConfig(undefined, devCommand)

    let term: IPty
    try {
      const spawnCwd = record.customCwd ? path.resolve(projectRoot, record.customCwd) : projectRoot
      const spawnEnv = record.customEnv
        ? { ...(process.env as Record<string, string>), ...record.customEnv }
        : (process.env as Record<string, string>)

      term = spawnPty(shellConfig.shell.path, shellConfig.args, {
        name: 'xterm-color',
        cols: 120,
        rows: 30,
        cwd: spawnCwd,
        env: spawnEnv
      })
    } catch (err) {
      // surfaced: failSession marks the session failed and emits session:failed
      this.failSession(record, {
        reason: 'spawn-error',
        message: `Failed to spawn dev server: ${(err as Error).message}`
      })
      return session
    }

    const runId = ++record.runId
    const run = new DevServerRun<IPty>({
      runId,
      ptyId: `preview:${session.id}`,
      term,
      registry: ptyRegistry,
      isCurrent: () => record.runId === runId && record.run === run,
      urlTimeoutMs: URL_DETECTION_TIMEOUT_MS,
      onUrl: (url) => this.onRunUrl(record, run, url),
      onExit: (exitCode) => this.onRunExit(record, run, exitCode),
      onUrlTimeout: () =>
        this.failSession(record, {
          reason: 'url-not-detected',
          message:
            `No localhost URL appeared in the dev-server output within ${URL_DETECTION_TIMEOUT_MS / 1000} s, ` +
            'so the dev server was stopped. It may bind to a non-localhost address, print a tunnel URL, ' +
            'or log in a format Kleron does not recognise. Check the output below, change the ' +
            'preview command in Settings → Preview, or start the server yourself and enter its URL.',
          ptyTail: run.logTail()
        }),
      onPortInUse: (port) => this.failSession(record, portInUseFailure(port, run.logTail()))
    })
    record.run = run
    session.devServerPtyId = run.ptyId

    return session
  }

  /**
   * The current run printed its URL: mount the view and attach the debugger
   * before flipping to `ready`, so consumers never see a `ready` session whose
   * view doesn't exist. Every continuation re-checks the run, because a stop
   * or restart can land while the mount is in flight.
   */
  private onRunUrl(
    record: InternalPreviewSessionRecord,
    run: DevServerRun<IPty>,
    url: string
  ): void {
    const { session } = record
    if (session.status !== 'starting') return
    session.url = url
    session.lastActiveAt = Date.now()
    this.emit('session:url-detected', { session, url })
    this.mountSessionView(record, url).then(
      async () => {
        if (!run.live() || session.status !== 'starting') return
        session.status = 'ready'
        session.lastActiveAt = Date.now()
        this.emitChanged(session)
        // Retention frames for the crashed state; fires now and on interval.
        this.startScreenshotCapture(record)
        // If this session pushes us over the cap, sleep the least recent one.
        await this.enforceSessionCap(session.id).catch((err) => {
          console.warn('[preview:session-cap] could not enforce the session cap', {
            sessionId: session.id,
            err
          })
        })
      },
      (err: Error) => {
        // A stop or restart during the mount rejects loadURL; that is not a
        // crash of the current run (C5).
        if (!run.live() || session.status !== 'starting') return
        this.failSession(record, {
          reason: 'mount-error',
          message: `Failed to mount preview view: ${err.message}`,
          ptyTail: run.logTail()
        })
      }
    )
  }

  /** The current run's dev server exited on its own (the run is already released). */
  private onRunExit(
    record: InternalPreviewSessionRecord,
    run: DevServerRun<IPty>,
    exitCode: number
  ): void {
    const { session } = record
    record.run = null
    session.devServerPtyId = null
    if (session.status === 'starting') {
      session.lastErrorLog = run.logTail()
      // A server that dies on a taken port usually exits before the
      // detector's settle window reports the conflict.
      const conflict = run.portConflict()
      this.failSession(
        record,
        conflict
          ? portInUseFailure(conflict.port, run.logTail())
          : {
              reason: 'dev-server-exited',
              message: `Dev server exited (code ${exitCode}) before a localhost URL was detected.`,
              ptyTail: run.logTail()
            }
      )
    } else if (session.status === 'ready' || session.status === 'sleeping') {
      // Stop the retention loop before disposing the view so a capture can't
      // race a destroyed webContents; the last frame stays on the record.
      this.stopScreenshotCapture(record)
      session.lastErrorLog = run.logTail()
      this.disposeView(record)
      session.status = 'crashed'
      session.lastActiveAt = Date.now()
      this.emit('session:crashed', {
        session,
        reason: `Dev server exited unexpectedly (code ${exitCode})`
      })
      this.emitChanged(session)
    }
  }

  /**
   * Start a `kind: 'static'` session (WS14-4), or a manual-URL `dev-server`
   * session (WS18-12 G1). No PTY, no dev command, no URL detection — the load
   * target is already known (`session.staticUrl`). We flip idle → starting,
   * mount the WebContentsView (on the session's partition, if any; a manual
   * URL uses the default session like any dev server) directly at that URL,
   * attach the CDP debugger, and settle on `ready`.
   *
   * On mount failure the session is failed with `mount-error` rather than left
   * spinning, mirroring the dev-server path's contract that consumers never see
   * a `ready` session whose view doesn't exist.
   *
   * The caller is responsible for having registered any custom protocol handler
   * (e.g. `kleron-artifact://`) and network policy on the partition session
   * before calling start() — the manager stays scheme-agnostic.
   */
  private async startStatic(record: InternalPreviewSessionRecord): Promise<PreviewSession> {
    const { session } = record

    const manual = session.kind !== 'static'
    // A manual URL is user-typed: re-check it is plain http(s) before loading.
    const staticUrl = manual
      ? normalizeManualPreviewUrl(session.staticUrl ?? '')
      : session.staticUrl?.trim()
    if (!staticUrl) {
      this.failSession(record, {
        reason: 'no-static-url',
        message: manual
          ? `"${session.staticUrl}" is not an http or https URL the preview can open.`
          : 'Static preview session created without a staticUrl. Pass { kind: "static", staticUrl } to create().'
      })
      return session
    }

    session.status = 'starting'
    session.url = null
    session.lastErrorLog = null
    session.lastActiveAt = Date.now()
    record.lastFailure = null
    this.emitChanged(session)

    try {
      await this.mountSessionView(record, staticUrl)
    } catch (err) {
      // surfaced: failSession marks the session failed and emits session:failed
      const message = (err as Error).message
      this.failSession(
        record,
        manual && message.includes('ERR_')
          ? {
              reason: 'server-unreachable',
              message:
                `Nothing answered at ${staticUrl} (${message.replace(/^loadURL failed: /, '')}). ` +
                'Start the server, or check the address, then try again.'
            }
          : {
              reason: 'mount-error',
              message: `Failed to mount ${manual ? 'the' : 'static'} preview view: ${message}`
            }
      )
      return session
    }

    // Re-check status: a stop() may have raced in during the async mount.
    if (session.status !== 'starting') return session

    session.url = staticUrl
    session.status = 'ready'
    session.lastActiveAt = Date.now()
    this.emitChanged(session)
    // Retention screenshots apply to static sessions exactly as they do to
    // dev-server ones. The concurrent-session cap does not — see
    // enforceSessionCap for why an artifact view is not an over-subscription.
    this.startScreenshotCapture(record)

    return session
  }

  /**
   * Tear down a session. Idempotent per WS-A lifecycle invariants —
   * `stop()` on an already-stopped session returns success quietly, and
   * concurrent calls are guarded by the `stopping` flag so the teardown
   * sequence runs exactly once even when `mainWindow.on('close')` and
   * `app.on('before-quit')` fire back-to-back.
   *
   * Cleanup ordering (load-bearing — do not reorder):
   *   1. Stop screenshot capture loop
   *   2. Release the run (PTY listeners, detector, watchdog)
   *   3. disposeView: debugger.detach → removeChildView → webContents.close
   *   4. Kill the dev server's process tree
   *   5. Flip status to `stopped` and broadcast
   */
  async stop(sessionId: string): Promise<void> {
    const record = this.records.get(sessionId)
    if (!record) return // idempotent: missing session is fine
    const { session } = record

    if (session.status === 'stopped') return // idempotent
    if (record.stopping) return // concurrent stop() already in-flight
    record.stopping = true

    try {
      // Stop the retention screenshot loop before any teardown — capture calls
      // against a mid-destruction webContents throw and would drop us out of
      // the rest of cleanup on the way past.
      this.stopScreenshotCapture(record)

      // Release the run first so its PTY exit doesn't race the teardown.
      const run = record.run
      record.run = null
      run?.release()

      // Tear the embedded view down BEFORE killing the dev-server PTY. The
      // ordering inside disposeView (detach debugger → removeChildView → close)
      // is the load-bearing invariant from WS-A §Lifecycle invariants.
      this.disposeView(record)

      run?.kill()
      session.devServerPtyId = null

      session.status = 'stopped'
      session.url = null
      session.debuggerAttached = false
      session.lastActiveAt = Date.now()
      this.emitChanged(session)
    } finally {
      record.stopping = false
    }
  }

  /**
   * Stop + start, preserving the session id (resolved OQ#5).
   * Implementation reuses stop() and start() so cleanup ordering stays in one place.
   */
  async restart(sessionId: string): Promise<PreviewSession> {
    await this.stop(sessionId)
    const record = this.records.get(sessionId)
    if (!record) {
      throw new Error(`[PreviewSessionManager.restart] no session with id="${sessionId}"`)
    }
    // Reset to idle so start() will accept it
    record.session.status = 'idle'
    return this.start(sessionId)
  }

  /**
   * Stop every active session. Called from `mainWindow.on('close')` and
   * `app.on('before-quit')`. stop()'s teardown is synchronous Electron and
   * PTY calls, so there is nothing to race a timeout against: a call that
   * blocked would block the event loop too (C9).
   *
   * Idempotent: safe to call from both close and before-quit in sequence.
   */
  async stopAll(): Promise<void> {
    const ids = Array.from(this.records.keys())
    await Promise.all(
      ids.map((id) =>
        this.stop(id).catch(() => {
          // app is closing; one failing teardown must not block the others
        })
      )
    )
  }

  /**
   * Stop any session whose `projectRoot` matches the given path. Used when a
   * worktree is being removed (merge or discard) — the preview session for
   * that worktree must be torn down before the worktree directory is deleted,
   * otherwise the dev-server PTY is left orphaned and the WebContentsView
   * points at a now-missing project.
   */
  async stopByProjectRoot(projectRoot: string): Promise<void> {
    for (const record of this.records.values()) {
      if (record.session.projectRoot === projectRoot) {
        await this.stop(record.session.id)
      }
    }
  }

  /**
   * Stop every dev-server session whose projectRoot is not inside one of
   * `roots` (C6). Called when the window's workspace changes: a project
   * switch (roots = []), opening a workspace file, removing a folder. Without
   * it the old folders' dev servers keep running with nothing to show them.
   */
  async stopDevServersOutside(roots: readonly string[]): Promise<void> {
    const inside = (p: string): boolean =>
      roots.some(
        (root) => p === root || p.startsWith(root.endsWith(path.sep) ? root : root + path.sep)
      )
    for (const record of this.records.values()) {
      const { session } = record
      if (session.kind !== 'dev-server' || session.status === 'stopped') continue
      if (session.projectRoot && inside(session.projectRoot)) continue
      await this.stop(session.id).catch(() => {
        // one failing teardown must not keep the remaining outside sessions running
      })
    }
  }

  // ---------------------------------------------------------------------------
  // Sleep / Wake + concurrent-session cap enforcement
  // ---------------------------------------------------------------------------

  /**
   * Put a `ready` session to sleep. Detaches the CDP debugger, unmounts the
   * `WebContentsView`, and stops the screenshot capture loop — but keeps the
   * dev-server PTY alive so `wake()` can remount without a server restart.
   *
   * Idempotent: sleeping an already-sleeping session is a no-op.
   */
  async sleep(sessionId: string): Promise<void> {
    const record = this.records.get(sessionId)
    if (!record) {
      throw new Error(`[PreviewSessionManager.sleep] no session with id="${sessionId}"`)
    }
    const { session } = record
    if (session.status === 'sleeping') return

    if (session.status !== 'ready') {
      throw new Error(
        `[PreviewSessionManager.sleep] session "${sessionId}" is "${session.status}", expected "ready"`
      )
    }

    this.stopScreenshotCapture(record)
    this.disposeView(record)

    session.status = 'sleeping'
    session.lastActiveAt = Date.now()
    this.emitChanged(session)
  }

  /**
   * Wake a sleeping session. Remounts the `WebContentsView` at the session's
   * existing URL, reattaches the CDP debugger, and restarts the screenshot
   * capture loop — all without restarting the dev server.
   *
   * If the concurrent-session cap would be exceeded by waking this session,
   * the least-recently-active ready session is slept first.
   */
  async wake(sessionId: string): Promise<PreviewSession> {
    const record = this.records.get(sessionId)
    if (!record) {
      throw new Error(`[PreviewSessionManager.wake] no session with id="${sessionId}"`)
    }
    const { session } = record

    if (session.status !== 'sleeping') {
      throw new Error(
        `[PreviewSessionManager.wake] session "${sessionId}" is "${session.status}", expected "sleeping"`
      )
    }

    if (!session.url) {
      throw new Error(
        `[PreviewSessionManager.wake] session "${sessionId}" has no URL — cannot remount`
      )
    }

    // Enforce the cap before waking so we never exceed it (see enforceSessionCap).
    await this.enforceSessionCap(sessionId)

    const runId = record.runId
    await this.mountSessionView(record, session.url)

    // A stop, restart or crash may have landed during the mount (C4). Each of
    // those disposes the view itself; just never overwrite it with `ready`.
    if (session.status !== 'sleeping' || record.runId !== runId) return session
    session.status = 'ready'
    session.lastActiveAt = Date.now()
    this.emitChanged(session)
    this.startScreenshotCapture(record)

    return session
  }

  /**
   * Enforce the concurrent-session cap. If the number of `ready` sessions
   * (excluding `excludeSessionId`) is at or above the cap, sleep the
   * least-recently-active `ready` session to make room.
   *
   * **Only `dev-server` sessions participate**, on either side. The cap exists
   * because a preview session owns a running dev server — a real process with
   * a port, a file watcher and a bundler's memory footprint — and more than one
   * of those at a time is what it is there to prevent.
   *
   * A `static` session (WS14-4 artifacts) owns none of that: it is a
   * `WebContentsView` pointed at bytes on disk. Counting them meant every new
   * artifact view, agent screenshot or preview start silently slept whichever
   * artifact panel was already open — destroying its view and leaving the panel
   * blank with no path back, since nothing on the renderer side wakes a slept
   * session. Two artifact panels side by side is a legitimate layout, not an
   * over-subscription.
   */
  private async enforceSessionCap(excludeSessionId?: string): Promise<void> {
    // Hard-coded: there is no setting yet (spec Q4, deferred until the
    // lifecycle fixes have settled).
    const cap = 1
    const readySessions = Array.from(this.records.values())
      .filter(
        (r) =>
          r.session.kind === 'dev-server' &&
          r.session.status === 'ready' &&
          r.session.id !== excludeSessionId
      )
      .sort((a, b) => a.session.lastActiveAt - b.session.lastActiveAt)

    // Sleep enough sessions to stay within the cap (cap - 1 because the
    // incoming session will occupy one slot).
    const excess = readySessions.length - (cap - 1)
    for (let i = 0; i < excess; i++) {
      await this.sleep(readySessions[i].session.id)
    }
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
      switch (event) {
        case 'load': {
          wc.on('did-finish-load', listener)
          return () => wc.off('did-finish-load', listener)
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
          return () => wc.off('did-fail-load', onFail)
        }
        case 'navStart': {
          const onStart = (details: { isMainFrame: boolean; isSameDocument: boolean }): void => {
            if (details.isMainFrame && !details.isSameDocument) listener()
          }
          wc.on('did-start-navigation', onStart)
          return () => wc.off('did-start-navigation', onStart)
        }
        case 'commit': {
          const onInPage = (_event: unknown, _url: string, isMainFrame: boolean): void => {
            if (isMainFrame) listener()
          }
          wc.on('dom-ready', listener)
          wc.on('did-navigate-in-page', onInPage)
          return () => {
            wc.off('dom-ready', listener)
            wc.off('did-navigate-in-page', onInPage)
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

  private loadResult(
    record: InternalPreviewSessionRecord,
    outcome: SettleOutcome,
    fallbackUrl: string
  ): PreviewLoadResult {
    const wc = record.view!.webContents
    record.session.url = wc.getURL() || record.session.url || fallbackUrl
    record.session.lastActiveAt = Date.now()
    this.emitChanged(record.session)
    return {
      url: record.session.url ?? fallbackUrl,
      ready: outcome.ready,
      errored: outcome.errored,
      settledBy: outcome.settledBy,
      title: wc.getTitle()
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
    try {
      const result = (await record.view.webContents.debugger.sendCommand('Page.captureScreenshot', {
        format: 'png'
      })) as { data: string }
      if (!result?.data) return null
      return `data:image/png;base64,${result.data}`
    } catch {
      // debugger detached or page gone mid-capture; the thumbnail is optional
      return null
    }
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
    const view = record.view
    if (!view || view.webContents.isDestroyed()) return
    try {
      view.setBounds(this.toWindowBounds(bounds))
    } catch {
      // setBounds throws if the view has been removed mid-call. Safe to swallow —
      // the next setBounds (or session teardown) will reconcile state.
    }
  }

  /**
   * Renderer CSS px → window DIP, which is what `setBounds` takes.
   *
   * The renderer measures in CSS px, and the app's UI scale is the host
   * window's page zoom, so one CSS px is `zoomFactor` DIP. (Never
   * `devicePixelRatio`: DIP are already device-independent — see WS9-2.)
   * Rounded because Electron's setBounds requires integers.
   */
  private toWindowBounds(bounds: { x: number; y: number; width: number; height: number }): {
    x: number
    y: number
    width: number
    height: number
  } {
    const host = this.parentWindow
    const zoom = host && !host.isDestroyed() ? host.webContents.getZoomFactor() : 1
    return {
      x: Math.round(bounds.x * zoom),
      y: Math.round(bounds.y * zoom),
      width: Math.round(bounds.width * zoom),
      height: Math.round(bounds.height * zoom)
    }
  }

  /**
   * Re-place every mounted view from its last reported rect. Called when the
   * host zoom changes: a panel whose CSS-px rect did not move still has new
   * window coordinates, and the renderer dedupes unchanged rects.
   */
  reapplyBounds(): void {
    for (const record of this.records.values()) {
      const view = record.view
      if (!view || !record.lastBounds || view.webContents.isDestroyed()) continue
      try {
        view.setBounds(this.toWindowBounds(record.lastBounds))
      } catch {
        // Removed mid-call; the next setBounds reconciles.
      }
    }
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
    const view = record.view
    if (!view || view.webContents.isDestroyed()) return
    // Redundant toggles are not free: hiding a WebContentsView releases its
    // compositor surface, and re-showing it can leave the view blank until
    // something forces a repaint. A resize that pushes the same value on every
    // frame must not put the view through that.
    if (unchanged) return
    try {
      view.setVisible(visible)
    } catch {
      // Same rationale as setBounds — never throw past the IPC boundary.
    }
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
    const next = clampPreviewZoom(factor)
    const changed = Math.abs(next - record.session.zoomFactor) > 0.001
    record.session.zoomFactor = next
    this.applyZoom(record)
    if (changed) this.emitChanged(record.session)
  }

  /** Push the record's zoom factor onto the mounted view, if any. */
  private applyZoom(record: InternalPreviewSessionRecord): void {
    const view = record.view
    if (!view || view.webContents.isDestroyed()) return
    try {
      if (Math.abs(view.webContents.getZoomFactor() - record.session.zoomFactor) > 0.001) {
        view.webContents.setZoomFactor(record.session.zoomFactor)
      }
    } catch {
      // View torn down mid-call — the next mount re-applies from the record.
    }
  }

  // ---------------------------------------------------------------------------
  // Internal: WebContentsView creation + CDP attach
  // ---------------------------------------------------------------------------

  /**
   * Create a `WebContentsView`, mount it into the parent window's contentView
   * tree, load the dev-server URL, and attach the Chrome DevTools Protocol
   * debugger at version 1.3. Called from the URL-detected callback in
   * start(); never called directly from the IPC layer.
   *
   * Security boundary (charter §5.3, WS-A §Risks): the preview hosts the
   * user's untrusted dev server. `sandbox: true`, `contextIsolation: true`,
   * and **no preload** so the page cannot reach into Kleron's preload
   * bridge. CDP commands originate from main, never from the preview's
   * page context.
   *
   * Teardown (detach → removeChildView → close) lives in disposeView. A mount
   * that fails part-way disposes its own view before rethrowing.
   */
  private async mountSessionView(record: InternalPreviewSessionRecord, url: string): Promise<void> {
    if (!this.parentWindow || this.parentWindow.isDestroyed()) {
      throw new Error('parent BrowserWindow is not attached or has been destroyed')
    }
    if (record.view) {
      // Defensive: a previous mount somehow survived. Tear it down before
      // creating a new one so we never leak a debugger session.
      this.disposeView(record)
    }

    const view = new WebContentsView({
      webPreferences: {
        // The preview is the user's untrusted dev server. Sandbox + isolation on.
        // No preload — see security note above.
        sandbox: true,
        contextIsolation: true,
        // Deliberate (WS18-11 F5): a hidden preview (CODE tab, collapsed slot)
        // is throttled like a background tab, so the user's app stops burning
        // rAF and timer CPU while nobody can see it. The cost is a possible
        // first-frame delay on re-show. Re-measure before flipping this off.
        backgroundThrottling: true,
        // Static sessions (WS14-4) mount on a dedicated partition (e.g.
        // `artifact:<id>`) so cookies / storage never leak into the app's
        // default session. Dev-server sessions leave this undefined and use the
        // default session. The caller registers protocol handlers + network
        // policy on `session.fromPartition(partition)` before start().
        ...(record.partition ? { partition: record.partition } : {})
      }
    })
    // Paint the panel surface so page reloads (HMR full-reload) don't flash
    // white through to the "Starting preview…" fallback.
    view.setBackgroundColor(currentWindowChrome().view)
    record.view = view

    try {
      this.parentWindow.contentView.addChildView(view)
    } catch (err) {
      // If addChildView fails the view is orphaned. Drop the reference so
      // failSession doesn't try to detach a debugger that was never attached.
      record.view = null
      throw new Error(`addChildView failed: ${(err as Error).message}`)
    }

    // A mount that fails part-way must not leave its view attached (C3) —
    // unless a newer mount already replaced it.
    try {
      await this.wireSessionView(record, view, url)
    } catch (err) {
      if (record.view === view) this.disposeView(record)
      throw err
    }
  }

  /** The second half of a mount: listeners, debugger arm, first load. */
  private async wireSessionView(
    record: InternalPreviewSessionRecord,
    view: WebContentsView,
    url: string
  ): Promise<void> {
    // Apply bounds + visibility from whatever the renderer has already told us.
    // Falls back to a 0x0 hidden view so the embed never flashes onto the chrome
    // before the canvas region has measured itself.
    const initialBounds = record.lastBounds ?? { x: 0, y: 0, width: 0, height: 0 }
    try {
      view.setBounds(this.toWindowBounds(initialBounds))
      view.setVisible(record.lastVisible)
    } catch {
      // Non-fatal — bounds may not yet be valid; renderer will push an update.
    }

    // --- Keyboard shortcut forwarding ---
    // The WebContentsView is a separate web contents that captures all keyboard
    // events when focused. Shortcuts (Ctrl+I for picker, Escape) must be
    // forwarded to the main renderer so capture-phase listeners can fire. We
    // intercept the key on the preview side, focus the parent renderer, and
    // re-inject the keystroke via `sendInputEvent` so it arrives as a real
    // KeyboardEvent that the renderer can match.
    view.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return
      const pw = this.parentWindow
      if (!pw || pw.isDestroyed()) return
      const key = input.key.toLowerCase()

      // Zoom keys — Ctrl/Cmd + = / - / 0 (Alt variants included so the
      // preview.zoom* shortcuts work while the page has focus) act on THIS
      // view. Handled here, not forwarded, so the default Electron menu's zoom
      // roles never reach the page and the session record stays authoritative.
      if (isPrimaryModifier(input)) {
        const zoomKey = zoomKeyFromCode(input.code)
        if (zoomKey) {
          event.preventDefault()
          const current = record.session.zoomFactor
          this.setZoom(
            record.session.id,
            zoomKey === 'reset' ? 1 : stepPreviewZoom(current, zoomKey)
          )
          return
        }
      }

      const shouldForward =
        // Ctrl+I — picker toggle
        (key === 'i' && input.control && !input.alt && !input.meta && !input.shift) ||
        // Ctrl+K — chord leader (Ctrl+K Ctrl+P, Ctrl+K Ctrl+O, etc.)
        (key === 'k' && input.control && !input.alt && !input.meta && !input.shift) ||
        // Ctrl+Alt+R — preview reload
        (key === 'r' && input.control && input.alt && !input.meta && !input.shift) ||
        // Ctrl+Shift+. — pin selection as context card
        (key === '>' && input.control && !input.alt && !input.meta && input.shift) ||
        // Ctrl+Shift+Backspace — dismiss all context cards
        (key === 'backspace' && input.control && !input.alt && !input.meta && input.shift) ||
        // Escape — exit picker / dismiss diff modal
        (key === 'escape' && !input.control && !input.alt && !input.meta)

      if (shouldForward) {
        event.preventDefault()
        pw.webContents.focus()
        pw.webContents.sendInputEvent({
          type: 'keyDown',
          keyCode: input.key,
          modifiers: [
            ...(input.control ? (['control'] as const) : []),
            ...(input.shift ? (['shift'] as const) : []),
            ...(input.alt ? (['alt'] as const) : []),
            ...(input.meta ? (['meta'] as const) : [])
          ]
        })
      }
    })

    // --- Zoom ---
    // Ctrl+wheel: Electron surfaces the gesture as `zoom-changed` instead of
    // zooming. Step our ladder and apply on the next tick so the result lands
    // after anything Chromium might do with the same wheel event.
    view.webContents.on('zoom-changed', (_event, direction) => {
      const next = stepPreviewZoom(record.session.zoomFactor, direction)
      setImmediate(() => this.setZoom(record.session.id, next))
    })
    // Every committed navigation (HMR full reload, in-app links, agent
    // navigate) restores Chromium's per-origin zoom — re-assert ours. It also
    // replaces the document, so node-scoped state (the picker) must reset.
    view.webContents.on('did-navigate', (_event, navigatedUrl) => {
      this.applyZoom(record)
      if (record.view !== view) return
      this.emit('session:navigated', { sessionId: record.session.id, url: navigatedUrl })
    })

    // --- CDP plumbing ---
    // One fan-out per view into the session's listener set, so subscriptions
    // outlive this view and any re-attach (see onCdpEvent).
    view.webContents.debugger.on('message', (_event, method: string, params: unknown) => {
      for (const listener of record.cdpListeners) {
        try {
          listener(method, params)
        } catch (err) {
          console.warn(
            `[PreviewSession ${record.session.id}] CDP listener threw on ${method}:`,
            err
          )
        }
      }
    })
    // Logged so we learn whether Electron really detaches on reload/HMR
    // (WS18-10 E1). did-finish-load re-attaches and re-arms either way.
    view.webContents.debugger.on('detach', (_event, reason: string) => {
      if (record.view !== view) return // our own disposeView
      console.warn(`[PreviewSession ${record.session.id}] CDP debugger detached: ${reason}`)
      if (record.session.debuggerAttached) {
        record.session.debuggerAttached = false
        this.emitChanged(record.session)
      }
    })

    // Attach and arm BEFORE the first load so first-document console and
    // network events are captured (D10 / E10). Re-check isDestroyed: the
    // parent window may have closed between URL detection and now.
    if (view.webContents.isDestroyed()) {
      throw new Error('webContents was destroyed before debugger.attach')
    }
    // A never-navigated webContents has no document, and CDP domain enables
    // sent to it never answer, so the mount would wait on them forever.
    // about:blank gives them a target; enabled domains carry over to the
    // real navigation below.
    await view.webContents.loadURL('about:blank').catch(() => undefined) // blank load only gives CDP a target; a failure surfaces on the real load
    try {
      await this.armDebugger(record, view, true)
    } catch (err) {
      throw new Error(`debugger.attach failed: ${(err as Error).message}`)
    }

    try {
      await view.webContents.loadURL(url)
    } catch (err) {
      if (!isAbortedLoad(err)) throw new Error(`loadURL failed: ${(err as Error).message}`)
      // The page replaced its own first load: Vite's dependency optimizer
      // reloads a cold page, and a client-side redirect does the same. That
      // navigation is still under way, so wait for it rather than fail.
      await waitForReplacementLoad(view.webContents, PREVIEW_NAV_TIMEOUT_MS)
    }
    this.applyZoom(record)

    // --- Renderer process crash handler ---
    // If the embedded page's renderer process crashes (bad JS from HMR, OOM,
    // GPU fault, etc.), the view goes blank while the session stays `ready`.
    // Reload the page to recover, up to the crash-loop cap.
    view.webContents.on('render-process-gone', (_event, details) => {
      if (view.webContents.isDestroyed()) return
      if (record.session.status !== 'ready') return

      console.warn(
        `[PreviewSession ${record.session.id}] renderer process gone: ${details.reason} (exit ${details.exitCode})`
      )
      // A page that crashes its renderer on every load would reload forever
      // (C8): stop after RENDER_CRASH_LIMIT crashes inside the window.
      const now = Date.now()
      record.renderCrashes = record.renderCrashes.filter((t) => now - t < RENDER_CRASH_WINDOW_MS)
      record.renderCrashes.push(now)
      if (record.renderCrashes.length >= RENDER_CRASH_LIMIT) {
        record.renderCrashes = []
        this.failSession(record, {
          reason: 'page-crashed',
          message:
            `The page crashed ${RENDER_CRASH_LIMIT} times in ${RENDER_CRASH_WINDOW_MS / 1000} s ` +
            `(last: ${details.reason}), so Kleron stopped reloading it. Fix the page, then restart the preview.`
        })
        return
      }
      // Attempt to recover by reloading the page. The dev server should
      // still be running (the PTY didn't exit), so a fresh load should work.
      if (record.session.url) {
        view.webContents.loadURL(record.session.url).catch(() => {
          // If reload also fails, the session is effectively dead. Let the
          // screenshot loop detect the issue and the user can restart.
        })
      }
    })

    // --- Unresponsive handler ---
    // The embedded page may become unresponsive during HMR (large module
    // graph update, infinite loop in user code). Log it so we have
    // diagnostic breadcrumbs.
    view.webContents.on('unresponsive', () => {
      console.warn(`[PreviewSession ${record.session.id}] page became unresponsive`)
    })
    view.webContents.on('responsive', () => {
      console.log(`[PreviewSession ${record.session.id}] page responsive again`)
    })

    // --- Page navigation / reload listeners ---
    // Vite HMR may trigger a full page reload (location.reload()) when it
    // can't hot-swap a module. Re-attach the CDP debugger if navigation
    // detaches it, and take a fresh retention screenshot on completion.
    view.webContents.on('did-finish-load', () => {
      if (view.webContents.isDestroyed()) return
      this.applyZoom(record)
      if (record.session.status !== 'ready') return

      // Re-attach the CDP debugger if it was dropped during navigation; the
      // arm re-enables every claimed domain so consumers keep receiving.
      if (!view.webContents.debugger.isAttached()) {
        this.armDebugger(record, view, false).then(
          () => this.emitChanged(record.session),
          (err) => {
            console.warn(`[PreviewSession ${record.session.id}] debugger re-attach failed:`, err)
            record.session.debuggerAttached = false
            this.emitChanged(record.session)
          }
        )
      }
      void this.captureRetentionScreenshot(record)
    })

    // The server's own origin: a refused connection there means the server is
    // gone, while one on any other origin (a typo in the URL bar) does not.
    const serverOrigin = safeOrigin(url)
    view.webContents.on(
      'did-fail-load',
      (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
        if (view.webContents.isDestroyed()) return
        if (record.session.status !== 'ready') return
        if (errorCode !== ERR_ABORTED) {
          console.warn(
            `[PreviewSession ${record.session.id}] did-fail-load: ${errorCode} ${errorDescription}`
          )
        }
        // After ready, a refused main-frame load on the server's origin means
        // the server died (or, for a manual URL, was stopped elsewhere) — mark
        // the session crashed rather than leave Chromium's error page up (G4).
        // Deferred so the view isn't torn down inside its own event.
        if (
          errorCode === ERR_CONNECTION_REFUSED &&
          isMainFrame &&
          serverOrigin !== null &&
          safeOrigin(validatedURL) === serverOrigin
        ) {
          setImmediate(() => {
            if (record.view !== view || record.session.status !== 'ready') return
            this.failSession(record, {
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
   * Attach the debugger if needed, re-enable every claimed domain, bump the
   * epoch and tell consumers (`session:debugger-attached`), then wait for any
   * domains they enabled in response. Used by the first mount (before
   * `loadURL`) and by every re-attach. Throws if the attach fails.
   */
  private async armDebugger(
    record: InternalPreviewSessionRecord,
    view: WebContentsView,
    freshView: boolean
  ): Promise<void> {
    if (!view.webContents.debugger.isAttached()) {
      view.webContents.debugger.attach('1.3')
    }
    record.session.debuggerAttached = true
    record.debuggerEpoch += 1
    // Sequential, in claim order: CSS.enable needs DOM enabled first. Each
    // wait is bounded so one wedged enable can't strand the mount.
    for (const domain of record.domainRefs.domains()) {
      try {
        await boundedWait(
          view.webContents.debugger.sendCommand(`${domain}.enable`),
          ARM_ENABLE_TIMEOUT_MS,
          `${domain}.enable`
        )
      } catch (err) {
        console.warn(`[PreviewSession ${record.session.id}] re-enable ${domain} failed:`, err)
      }
    }
    // A fresh view (start, restart, wake) is a new page: drop an agent's
    // emulation rather than surprise the user with a phone-sized page later.
    if (freshView) record.viewportOverride = null
    if (record.viewportOverride) {
      try {
        await view.webContents.debugger.sendCommand(
          'Emulation.setDeviceMetricsOverride',
          record.viewportOverride
        )
      } catch (err) {
        console.warn(`[PreviewSession ${record.session.id}] re-apply viewport failed:`, err)
      }
    }
    const event: DebuggerAttachedEvent = {
      sessionId: record.session.id,
      epoch: record.debuggerEpoch,
      freshView
    }
    // Listeners claim domains synchronously; collect those enables and wait.
    record.pendingEnables = []
    try {
      this.emit('session:debugger-attached', event)
    } finally {
      const pending = record.pendingEnables
      record.pendingEnables = null
      // Each entry already swallows its own rejection; a timeout is logged
      // and the mount goes on to load the page.
      await boundedWait(Promise.all(pending), ARM_ENABLE_TIMEOUT_MS, 'domain enables').catch(
        (err) => console.warn(`[PreviewSession ${record.session.id}] ${(err as Error).message}`)
      )
    }
  }

  /**
   * Teardown a session's `WebContentsView`. Follows the strict
   * detach → removeChildView → close ordering from WS-A §Lifecycle
   * invariants. Every step is `isDestroyed()`-guarded on both the parent
   * `BrowserWindow` and the child `WebContentsView` so partial teardown
   * states never throw past this method.
   */
  private disposeView(record: InternalPreviewSessionRecord): void {
    const view = record.view
    if (!view) return
    record.view = null

    // Step 1: Detach the CDP debugger. An attached debugger session can
    // prevent the WebContents from being released, which is the root cause
    // of the "Electron hangs on close" failure mode.
    try {
      if (!view.webContents.isDestroyed() && view.webContents.debugger.isAttached()) {
        view.webContents.debugger.detach()
      }
    } catch {
      // Detach failures are logged by Electron; do not let them halt teardown.
    }

    // Step 2: Remove the view from the parent window's contentView tree.
    // The parent may already be destroyed during app shutdown — that's fine,
    // Electron will GC the orphaned view once the main process exits as long
    // as the debugger was detached above.
    try {
      if (this.parentWindow && !this.parentWindow.isDestroyed()) {
        this.parentWindow.contentView.removeChildView(view)
      }
    } catch {
      // removeChildView throws if the view was never attached or the parent
      // is mid-destruction — safe to ignore.
    }

    // Step 3: Explicitly close the WebContents. Without this, Electron
    // sometimes keeps the renderer process alive past window close.
    try {
      if (!view.webContents.isDestroyed()) {
        view.webContents.close()
      }
    } catch {
      // close() throws on already-closed contents.
    }

    record.session.debuggerAttached = false
    // Per-document consumer state (in-flight requests) dies with the view.
    // Subscriptions and domain claims live on the record and re-arm on the
    // next mount.
    this.emit('session:view-disposed', { sessionId: record.session.id })
  }

  // ---------------------------------------------------------------------------
  // Internal helpers
  // ---------------------------------------------------------------------------

  /**
   * Begin the retention screenshot loop for a session. Captures one frame
   * immediately (so even a session that crashes within the first interval
   * still has something to render) and then on a fixed interval for as long
   * as the session stays `ready`. Idempotent — calling twice is a no-op so
   * sleep/wake transitions don't stack intervals.
   *
   * The capture itself uses `Page.captureScreenshot` as JPEG at quality 60:
   * this is a last-known-good snapshot for a crashed-state placeholder, not
   * a live feed, and a small payload keeps the IPC + store footprint sane.
   */
  private startScreenshotCapture(record: InternalPreviewSessionRecord): void {
    if (record.screenshotInterval) return
    // Fire the first capture immediately and then on interval. Both share the
    // same helper so any error handling stays in one place.
    void this.captureRetentionScreenshot(record)
    record.screenshotInterval = setInterval(() => {
      void this.captureRetentionScreenshot(record)
    }, SCREENSHOT_CAPTURE_INTERVAL_MS)
  }

  /** Clear the screenshot capture interval. Idempotent. */
  private stopScreenshotCapture(record: InternalPreviewSessionRecord): void {
    if (record.screenshotInterval) {
      clearInterval(record.screenshotInterval)
      record.screenshotInterval = null
    }
  }

  /**
   * One-shot CDP screenshot into `record.retainedScreenshotDataUri`. Emits
   * nothing: the frame is read on demand (getRetainedScreenshot), so an idle
   * preview costs no IPC. All failures are swallowed — the capture loop is
   * best-effort and must never crash the session it's supposed to be
   * safeguarding.
   *
   * Skipped while the view is hidden or unmeasured: a hidden view has no
   * fresh frame to give (the last visible one is what the crashed state
   * wants), and Chromium may not produce one, leaving the CDP call to hang.
   */
  private async captureRetentionScreenshot(record: InternalPreviewSessionRecord): Promise<void> {
    const view = record.view
    const { session } = record
    if (!view || view.webContents.isDestroyed()) return
    if (!view.webContents.debugger.isAttached()) return
    if (session.status !== 'ready') return
    if (!record.lastVisible || !record.lastBounds?.width || !record.lastBounds.height) return
    try {
      const result = (await view.webContents.debugger.sendCommand('Page.captureScreenshot', {
        format: 'jpeg',
        quality: 60
      })) as { data: string }
      if (!result?.data) return
      // Re-check status before committing — the loop may have fired during a
      // stop() that's mid-teardown, in which case we drop the frame.
      if (session.status !== 'ready') return
      record.retainedScreenshotDataUri = `data:image/jpeg;base64,${result.data}`
    } catch {
      // Capture can fail for benign reasons (page navigating, debugger
      // disconnecting mid-call). Keep the previous frame and try again next
      // tick — if the session truly died, the PTY exit handler will stop the
      // interval and flip us to `crashed` shortly.
    }
  }

  private emitChanged(session: PreviewSession): void {
    // Emit a fresh shallow clone so subscribers can't mutate internal state
    this.emit('session:changed', { ...session })
  }

  private failSession(record: InternalPreviewSessionRecord, failure: PreviewFailure): void {
    const { session } = record
    record.lastFailure = failure
    // A failed run must not leave its dev server behind (C1).
    const run = record.run
    record.run = null
    run?.kill()
    session.devServerPtyId = null
    session.lastErrorLog = failure.ptyTail ?? session.lastErrorLog
    // Move to a terminal status. Without this the session is left in whatever
    // state it failed from — almost always `starting` — and the renderer keeps
    // showing the "Starting preview…" spinner forever with no recovery path but
    // a manual stop. `crashed` is the error state the BUILD UI renders with the
    // failure message + a Restart button. Also stop the retention screenshot
    // loop and tear down any partially-mounted view (e.g. a mount that reached
    // addChildView but failed on loadURL) so we don't leak a WebContentsView or
    // a detached CDP debugger.
    this.stopScreenshotCapture(record)
    this.disposeView(record)
    session.status = 'crashed'
    session.lastActiveAt = Date.now()
    this.emit('session:failed', { session, failure })
    this.emitChanged(session)
  }
}

/** The origin of `url`, or null when it doesn't parse. */
function safeOrigin(url: string): string | null {
  try {
    return new URL(url).origin
  } catch {
    // unparseable URL: the caller treats null as "no origin"
    return null
  }
}

/** The failure for a dev server whose port is already taken (G4). */
function portInUseFailure(port: number | null, ptyTail: string): PreviewFailure {
  const which = port === null ? "The dev server's port" : `Port ${port}`
  const attach = port === null ? 'enter its URL' : `enter http://localhost:${port}`
  return {
    reason: 'port-in-use',
    message:
      `${which} is already in use, so the dev server couldn't start. Another process, maybe a ` +
      'server you started in a terminal, is listening there. Stop it, change the port in the ' +
      `preview command (Settings → Preview), or, if that is your app, ${attach} to attach to it.`,
    ptyTail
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
