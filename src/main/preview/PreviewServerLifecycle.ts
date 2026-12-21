// =============================================================================
// Preview Mode — PreviewServerLifecycle
// =============================================================================
// The session state machine behind PreviewSessionManager: start (a dev-server
// run, or a static / manual URL), stop / restart, sleep / wake, the
// concurrent-session cap, and the shared failure path. Each dev-server start()
// is a run (devServerRun.ts): a PTY, a URL detector and a watchdog whose
// callbacks are ignored once a newer run or a stop has superseded them
// (WS18-8 D8). Views mount and dispose through PreviewViewHost.
// =============================================================================

import path from 'node:path'
import { sameLocalPath } from '@shared/platform'
import { isWithinProjectRoot } from '../util/pathConfinement'
import type { IPty } from 'node-pty'
import { ptyRegistry } from '../services/ptyRegistry'
import { getShellSpawnConfig } from '../services/shells'
import { spawnPty } from '../platform/ptyHelper'
import { DevServerRun } from './devServerRun'
import { normalizeManualPreviewUrl } from '@shared/preview/preview'
import type { PreviewSession, PreviewFailure } from '@shared/preview/preview'
import { startScreenshotCapture, stopScreenshotCapture } from './previewRetention'
import type { PreviewViewHost } from './PreviewViewHost'
import {
  getActiveTab,
  syncRecordFromTabs,
  type InternalPreviewSessionRecord,
  type PreviewSessionEvents
} from './previewSessionRecord'

/** How long to wait for a localhost URL after PTY spawn before giving up. */
const URL_DETECTION_TIMEOUT_MS = 30_000

/** What the lifecycle needs from the manager: its events, minus the failure path it owns. */
type LifecycleEvents = Omit<PreviewSessionEvents, 'failSession'>

export class PreviewServerLifecycle {
  /** In-flight wake promises per session, so concurrent wake calls coalesce cleanly. */
  private readonly pendingWakes = new Map<string, Promise<PreviewSession>>()

  constructor(
    private readonly records: Map<string, InternalPreviewSessionRecord>,
    private readonly view: PreviewViewHost,
    private readonly events: LifecycleEvents
  ) {}

  /**
   * Drop a root's `stopped` dev-server records (C7). They are fully torn down,
   * and left in place they pile up: every config switch stops one session and
   * creates another.
   */
  pruneStopped(projectRoot: string): void {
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
    record.initialUrl = null
    session.lastErrorLog = null
    session.lastActiveAt = Date.now()
    record.lastFailure = null
    this.events.emitChanged(session)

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
    const run: DevServerRun<IPty> = new DevServerRun<IPty>({
      runId,
      ptyId: `preview:${session.id}`,
      term,
      registry: ptyRegistry,
      isCurrent: (): boolean => record.runId === runId && record.run === run,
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
    record.initialUrl = url
    session.lastActiveAt = Date.now()
    this.events.emit('session:url-detected', { session, url })
    this.view.mount(record, url).then(
      async () => {
        if (!run.live() || session.status !== 'starting') return
        session.status = 'ready'
        session.lastActiveAt = Date.now()
        this.events.emitChanged(session)
        // Retention frames for the crashed state; fires now and on interval.
        startScreenshotCapture(record)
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
      stopScreenshotCapture(record)
      session.lastErrorLog = run.logTail()
      this.view.disposeAll(record)
      session.status = 'crashed'
      session.lastActiveAt = Date.now()
      this.events.emit('session:crashed', {
        session,
        reason: `Dev server exited unexpectedly (code ${exitCode})`
      })
      this.events.emitChanged(session)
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
    const rawStatic = session.staticUrl?.trim() ?? ''
    // A manual URL is user-typed: re-check it is plain http(s) before loading,
    // while allowing 'about:blank' for starting a blank tab via Browser: New Tab.
    const staticUrl =
      manual && rawStatic === 'about:blank'
        ? 'about:blank'
        : manual
          ? normalizeManualPreviewUrl(rawStatic)
          : rawStatic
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
    record.initialUrl = staticUrl
    session.lastErrorLog = null
    session.lastActiveAt = Date.now()
    record.lastFailure = null
    this.events.emitChanged(session)

    try {
      await this.view.mount(record, staticUrl)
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
    this.events.emitChanged(session)
    // Retention screenshots apply to static sessions exactly as they do to
    // dev-server ones. The concurrent-session cap does not — see
    // enforceSessionCap for why an artifact view is not an over-subscription.
    startScreenshotCapture(record)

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
      stopScreenshotCapture(record)

      // Release the run first so its PTY exit doesn't race the teardown.
      const run = record.run
      record.run = null
      run?.release()

      // Tear all embedded views down BEFORE killing the dev-server PTY.
      this.view.disposeAll(record)
      record.tabs = []
      record.activeTabId = null
      record.initialUrl = null
      record.viewportOverride = null
      syncRecordFromTabs(record)

      run?.kill()
      session.devServerPtyId = null

      session.status = 'stopped'
      session.url = null
      session.debuggerAttached = false
      session.lastActiveAt = Date.now()
      this.events.emitChanged(session)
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
      if (record.session.projectRoot && sameLocalPath(record.session.projectRoot, projectRoot)) {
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
    const inside = (p: string): boolean => roots.some((root) => isWithinProjectRoot(root, p))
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
    if (session.status === 'sleeping' || session.status === 'stopped') return

    if (session.status !== 'ready') {
      throw new Error(
        `[PreviewSessionManager.sleep] session "${sessionId}" is "${session.status}", expected "ready"`
      )
    }

    stopScreenshotCapture(record)
    const active = getActiveTab(record)
    if (active?.view) {
      await this.view.captureTabScrollY(active)
    }
    for (const tab of record.tabs) {
      if (tab.view) {
        this.view.snapshotTabMetadata(tab)
      }
      tab.state = 'hibernated'
      tab.canGoBack = false
      tab.canGoForward = false
    }
    this.view.disposeAll(record)
    syncRecordFromTabs(record)

    session.status = 'sleeping'
    session.lastActiveAt = Date.now()
    this.events.emitChanged(session)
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
    const inFlight = this.pendingWakes.get(sessionId)
    if (inFlight) return inFlight

    const record = this.records.get(sessionId)
    if (!record) {
      throw new Error(`[PreviewSessionManager.wake] no session with id="${sessionId}"`)
    }
    const { session } = record

    if (session.status === 'ready') return session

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

    const work = (async (): Promise<PreviewSession> => {
      // Only dev-server sessions participate in the single-server cap; waking
      // a static artifact panel must not sleep an active dev server.
      if (session.kind === 'dev-server') {
        await this.enforceSessionCap(sessionId)
      }

      // Re-check status after cap enforcement in case stop/crash landed meanwhile.
      if (session.status !== 'sleeping' || !session.url) return session

      const runId = record.runId
      const active = getActiveTab(record) ?? record.tabs[0] ?? null
      if (active) {
        record.activeTabId = active.id
        active.state = 'active'
        active.lastFocusedAt = Date.now()
        syncRecordFromTabs(record)
        await this.view.mountTab(record, active, active.url || session.url, {
          activate: true,
          restoreScrollY: active.scrollY,
          preserveViewportOverride: true
        })
      } else {
        await this.view.mount(record, session.url)
      }

      // A stop, restart or crash may have landed during the mount (C4). Each of
      // those disposes the view itself; just never overwrite it with `ready`.
      if (session.status !== 'sleeping' || record.runId !== runId) return session
      session.status = 'ready'
      session.lastActiveAt = Date.now()
      syncRecordFromTabs(record)
      this.events.emitChanged(session)
      startScreenshotCapture(record)

      return session
    })().finally(() => {
      if (this.pendingWakes.get(sessionId) === work) this.pendingWakes.delete(sessionId)
    })

    this.pendingWakes.set(sessionId, work)
    return work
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

  failSession(record: InternalPreviewSessionRecord, failure: PreviewFailure): void {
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
    stopScreenshotCapture(record)
    this.view.disposeAll(record)
    session.status = 'crashed'
    session.lastActiveAt = Date.now()
    this.events.emit('session:failed', { session, failure })
    this.events.emitChanged(session)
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
