// =============================================================================
// Phase X — Preview Mode — PreviewSessionManager
// =============================================================================
// The single authority for preview-session lifecycle across all worktrees.
// Per WS-A spec (resolved OQ#1, 2026-04-09) all Preview Mode main-process
// code lives under src/main/preview/.
//
// This file lands two bundled kanban cards together:
//
//   1. "Scaffold PreviewSessionManager skeleton + shared types"
//      - Implements the full interface from WS-A §Architecture as a typed
//        skeleton so downstream cards (WS-C, WS-D, WS-F) can import against
//        stable shapes without stubbing.
//
//   2. "Implement per-worktree dev-server PTY spawn + URL detection"
//      - Wires create() + start() + stop() against the existing PTY service
//        and the previewUrlDetector. start(sessionId) transitions
//        idle → starting → ready, populating session.url on first localhost
//        match. Surfaces a `session:failed` event with reason
//        `url-not-detected` when the watchdog expires, instead of spinning
//        forever.
//
// Methods that belong to OTHER workstream cards are present here as stubs
// so the interface compiles end-to-end and downstream PRs can land.
//
// **The spike at src/main/spike/previewSpike.ts is left in place for now.**
// Its replacement is gated on the "Mount WebContentsView + wire CDP" and
// "Wire cleanup ordering" cards landing — both of which depend on this
// skeleton being in main first. Once those merge, the spike + its IPC
// handlers in src/main/index.ts can be deleted.
//
// Reference: WS-A — Preview Session Layer §Architecture, §Lifecycle invariants.
// =============================================================================

import path from 'node:path'
import { EventEmitter } from 'events'
import { randomUUID } from 'crypto'
import pty from 'node-pty'
import { BrowserWindow, WebContentsView } from 'electron'
import { ptyRegistry } from '../services/ptyRegistry'
import { currentWindowChrome } from '../window/windowTheme'
import { getShellSpawnConfig } from '../services/shells'
import { createPreviewUrlDetector } from './previewUrlDetector'
import { detectSupport as detectSupportFn } from './previewSupportDetection'
import { clampPreviewZoom, stepPreviewZoom } from '@shared/preview/preview'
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

/**
 * Maximum time (ms) to wait for `debugger.detach()` + `removeChildView()` +
 * `webContents.close()` to complete before force-closing the webContents.
 *
 * In practice, all three calls are synchronous and complete in <1ms. This
 * timeout exists as a **production safety net** for the case where a wedged
 * CDP session blocks `debugger.detach()` and prevents the main process from
 * releasing the renderer, causing Electron to hang on quit. The timeout fires
 * on the next event-loop turn after the synchronous path completes (or after
 * 500ms if the path somehow blocks the event loop), ensuring the webContents
 * is always closed within a bounded window.
 *
 * **This will look like dead code in review.** That is intentional — the
 * failure mode it guards against (hung CDP session during app shutdown) is
 * rare, non-deterministic, and catastrophic when it hits. Do not remove.
 */
const FORCE_DETACH_TIMEOUT_MS = 500

/**
 * Interval between automatic `Page.captureScreenshot` calls while a session is
 * in the `ready` state. The most-recent screenshot is retained as
 * `lastScreenshotDataUri` so that the BUILD crashed state can render the last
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
  /** Cleanup hook installed in start() — clears the URL detection watchdog and detaches PTY listeners. */
  cleanupRunning: (() => void) | null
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
}

/**
 * Owns all preview sessions in the main process. One instance is constructed
 * at app startup; downstream code holds a reference and calls into it.
 *
 * The class extends EventEmitter so consumers can subscribe to lifecycle
 * events (`session:changed`, `session:url-detected`, `session:failed`,
 * `session:crashed`) per the WS-A spec.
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
   * directly and worktreeId/projectRoot are left null.
   */
  create(opts: CreatePreviewSessionOptions): PreviewSession {
    const now = Date.now()
    const kind = opts.kind ?? 'dev-server'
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
      staticUrl: kind === 'static' ? (opts.staticUrl ?? null) : null,
      debuggerAttached: false,
      zoomFactor: clampPreviewZoom(opts.zoomFactor ?? 1),
      lastScreenshotDataUri: null,
      lastErrorLog: null,
      lastActiveAt: now,
      createdAt: now
    }
    this.records.set(session.id, {
      session,
      cleanupRunning: null,
      view: null,
      lastBounds: null,
      lastVisible: true,
      screenshotInterval: null,
      stopping: false,
      customCwd: opts.cwd ?? null,
      customEnv: opts.env ?? null,
      partition: kind === 'static' ? (opts.partition ?? null) : null
    })
    this.emitChanged(session)
    return session
  }

  /**
   * Spawn the worktree's dev server through the existing PTY service, attach
   * the URL detector, transition idle → starting → ready on first localhost
   * match. If no URL appears within URL_DETECTION_TIMEOUT_MS, emit
   * `session:failed` with reason `url-not-detected` and leave the session in
   * `starting` so the renderer can offer a "paste URL manually" UX hook.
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

    // Static sessions (WS14-4) have no dev server: skip PTY spawn, custom-cwd
    // resolution, and URL detection entirely. Mount the view directly at the
    // pre-known URL.
    if (session.kind === 'static') {
      return this.startStatic(record)
    }

    const devCommand = session.projectSupport.devCommand
    if (!devCommand || devCommand.trim().length === 0) {
      this.failSession(record, {
        reason: 'no-dev-command',
        message:
          'No dev command resolved for this project. Configure preview.devCommand or rely on supported-project detection (not yet implemented).'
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
    this.emitChanged(session)

    // Spawn through node-pty using the same shell + args shape as the
    // terminal:spawn IPC handler. Registered in the shared ptyRegistry so the
    // global before-quit / window-close cleanup loops in src/main/index.ts
    // tear it down for free.
    const shellConfig = getShellSpawnConfig(undefined, devCommand)

    let term: ReturnType<typeof pty.spawn>
    try {
      const spawnCwd = record.customCwd ? path.resolve(projectRoot, record.customCwd) : projectRoot
      const spawnEnv = record.customEnv
        ? { ...(process.env as Record<string, string>), ...record.customEnv }
        : (process.env as Record<string, string>)

      term = pty.spawn(shellConfig.shell.path, shellConfig.args, {
        name: 'xterm-color',
        cols: 120,
        rows: 30,
        cwd: spawnCwd,
        env: spawnEnv
      })
    } catch (err) {
      this.failSession(record, {
        reason: 'spawn-error',
        message: `Failed to spawn dev server: ${(err as Error).message}`
      })
      return session
    }

    const ptyId = `preview:${session.id}`
    ptyRegistry.set(ptyId, term)
    session.devServerPtyId = ptyId

    const detector = createPreviewUrlDetector({
      onUrl: (url) => {
        if (session.status !== 'starting') return
        session.url = url
        session.lastActiveAt = Date.now()
        this.emit('session:url-detected', { session, url })
        // Mount the WebContentsView and attach the CDP debugger before
        // flipping the session into `ready`. mountSessionView is async; if it
        // throws (no parent window, loadURL failure, debugger.attach failure)
        // the session is failed instead of being marked ready, so downstream
        // consumers never see a `ready` session whose view doesn't exist.
        this.mountSessionView(record, url).then(
          async () => {
            if (session.status === 'starting') {
              session.status = 'ready'
              session.lastActiveAt = Date.now()
              this.emitChanged(session)
              // Kick off the retention screenshot loop so that if the dev
              // server later dies we have a recent frame to render in the
              // crashed state. Fires immediately + every interval while ready.
              this.startScreenshotCapture(record)
              // Enforce the concurrent-session cap: if this new session pushes
              // us over the limit, sleep the least-recently-active session.
              await this.enforceSessionCap(session.id).catch(() => {})
            }
          },
          (err: Error) => {
            this.failSession(record, {
              reason: 'mount-error',
              message: `Failed to mount preview view: ${err.message}`,
              ptyTail: detector.getLogTail()
            })
          }
        )
      }
    })

    const dataDisposable = term.onData((chunk: string) => {
      detector.feed(chunk)
    })

    const exitDisposable = term.onExit(({ exitCode }) => {
      // If the dev server exited before URL detection, that's a crash on the
      // starting path. If it exited after we already reached `ready`, classify
      // as `crashed` (the user's dev server died — show the crashed-state UX
      // when that card lands).
      if (session.status === 'starting') {
        session.lastErrorLog = detector.getLogTail()
        this.failSession(record, {
          reason: 'dev-server-exited',
          message: `Dev server exited (code ${exitCode}) before a localhost URL was detected.`,
          ptyTail: detector.getLogTail()
        })
      } else if (session.status === 'ready' || session.status === 'sleeping') {
        // Dev server died out from under us. Stop the screenshot loop BEFORE
        // disposing the view so we don't race a capture against a destroyed
        // webContents; the last frame written is retained on the session and
        // rendered by BuildCrashedState in the renderer.
        this.stopScreenshotCapture(record)
        session.lastErrorLog = detector.getLogTail()
        // Tear down the WebContentsView + CDP debugger per the lifecycle
        // invariants — holding a detached-renderer CDP session across a crash
        // is exactly the "hangs on quit" failure mode WS-A §Lifecycle
        // invariants warns about. disposeView is idempotent and guarded.
        this.disposeView(record)
        session.status = 'crashed'
        session.lastActiveAt = Date.now()
        this.emit('session:crashed', {
          session,
          reason: `Dev server exited unexpectedly (code ${exitCode})`
        })
        this.emitChanged(session)
      }
      // Cleanup
      ptyRegistry.delete(ptyId)
      detector.dispose()
      dataDisposable.dispose()
      exitDisposable.dispose()
      record.cleanupRunning = null
    })

    // URL-detection watchdog. If no URL appears in time, surface the
    // "paste URL manually" fallback path. The PTY itself stays alive — the
    // user may choose to manually point at it once they figure out the URL.
    const watchdog = setTimeout(() => {
      if (session.status !== 'starting' || detector.hasMatched()) return
      this.failSession(record, {
        reason: 'url-not-detected',
        message:
          `No localhost URL detected from dev-server output within ${URL_DETECTION_TIMEOUT_MS}ms. ` +
          `The dev server may be using a non-localhost bind, a tunnel URL, or a framework with non-standard logging. ` +
          `Use the manual URL entry path to point this session at the running server.`,
        ptyTail: detector.getLogTail()
      })
    }, URL_DETECTION_TIMEOUT_MS)

    record.cleanupRunning = (): void => {
      clearTimeout(watchdog)
      dataDisposable.dispose()
      exitDisposable.dispose()
      detector.dispose()
    }

    return session
  }

  /**
   * Start a `kind: 'static'` session (WS14-4). No PTY, no dev command, no URL
   * detection — the load target is already known (`session.staticUrl`). We flip
   * idle → starting, mount the WebContentsView (on the session's partition, if
   * any) directly at that URL, attach the CDP debugger, and settle on `ready`.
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

    const staticUrl = session.staticUrl
    if (!staticUrl || staticUrl.trim().length === 0) {
      this.failSession(record, {
        reason: 'no-static-url',
        message:
          'Static preview session created without a staticUrl. Pass { kind: "static", staticUrl } to create().'
      })
      return session
    }

    session.status = 'starting'
    session.url = null
    session.lastErrorLog = null
    session.lastActiveAt = Date.now()
    this.emitChanged(session)

    try {
      await this.mountSessionView(record, staticUrl)
    } catch (err) {
      this.failSession(record, {
        reason: 'mount-error',
        message: `Failed to mount static preview view: ${(err as Error).message}`
      })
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
   *   2. Clear PTY-attached listeners (cleanupRunning)
   *   3. disposeView: debugger.detach → removeChildView → webContents.close
   *   4. Kill dev-server PTY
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

      if (record.cleanupRunning) {
        try {
          record.cleanupRunning()
        } catch {
          // Cleanup hooks must never throw past stop()
        }
        record.cleanupRunning = null
      }

      // Tear the embedded view down BEFORE killing the dev-server PTY. The
      // ordering inside disposeView (detach debugger → removeChildView → close)
      // is the load-bearing invariant from WS-A §Lifecycle invariants.
      this.disposeView(record)

      if (session.devServerPtyId) {
        const term = ptyRegistry.get(session.devServerPtyId)
        if (term) {
          try {
            term.kill()
          } catch {
            // already dead — ignore
          }
          ptyRegistry.delete(session.devServerPtyId)
        }
        session.devServerPtyId = null
      }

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
   * `app.on('before-quit')` to enforce the "quitting with active previews
   * never hangs" invariant. Each session's stop() is raced against a
   * FORCE_DETACH_TIMEOUT_MS deadline — if any individual teardown hangs
   * (PTY kill blocks, CDP session wedged), the quit path proceeds anyway.
   *
   * Idempotent: safe to call from both close and before-quit in sequence.
   */
  async stopAll(): Promise<void> {
    const ids = Array.from(this.records.keys())
    await Promise.all(
      ids.map((id) =>
        Promise.race([
          this.stop(id).catch(() => {}),
          new Promise<void>((resolve) => setTimeout(resolve, FORCE_DETACH_TIMEOUT_MS))
        ])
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

    // Enforce the cap before waking so we never exceed maxConcurrentPreviews.
    await this.enforceSessionCap(sessionId)

    await this.mountSessionView(record, session.url)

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

  getByWorktree(worktreeId: string): PreviewSession | null {
    for (const record of this.records.values()) {
      if (record.session.worktreeId === worktreeId) return record.session
    }
    return null
  }

  // ---------------------------------------------------------------------------
  // Agent-driven navigation (WS18-2)
  // ---------------------------------------------------------------------------
  //
  // Navigation uses Electron's native `webContents.loadURL` / `reload` (the same
  // primitive `mountSessionView` uses), not CDP `Page.navigate`, and waits on the
  // native `did-finish-load` / `did-fail-load` events with a bounded timeout so a
  // wedged SPA returns a truthful `ready: false` rather than blocking forever.
  //
  // The ORIGIN boundary is NOT enforced here — callers pass an already-resolved,
  // origin-checked absolute URL (see previewOrigin.resolvePreviewNavigation). The
  // manager only performs a load on a live, ready session.

  private performLoad(
    wc: WebContentsView['webContents'],
    trigger: () => void,
    timeoutMs: number
  ): Promise<{ ready: boolean; errored: boolean }> {
    return new Promise((resolve) => {
      let settled = false
      const finish = (result: { ready: boolean; errored: boolean }): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        wc.off('did-finish-load', onFinish)
        wc.off('did-fail-load', onFail)
        resolve(result)
      }
      const onFinish = (): void => finish({ ready: true, errored: false })
      const onFail = (
        _event: unknown,
        _errorCode: number,
        _errorDescription: string,
        _validatedURL: string,
        isMainFrame: boolean
      ): void => {
        // Sub-frame failures (an ad iframe, a lazy chunk) don't mean the page
        // failed — only fail on the main frame.
        if (isMainFrame) finish({ ready: false, errored: true })
      }
      const timer = setTimeout(() => finish({ ready: false, errored: false }), timeoutMs)
      wc.on('did-finish-load', onFinish)
      wc.on('did-fail-load', onFail)
      trigger()
    })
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
    opts?: { timeoutMs?: number }
  ): Promise<{ url: string; ready: boolean; errored: boolean; title: string }> {
    const record = this.liveViewOrThrow(sessionId, 'navigate')
    const wc = record.view!.webContents
    const outcome = await this.performLoad(
      wc,
      () => {
        // loadURL rejects on client-side redirects / aborts; the load-event
        // listeners decide the real outcome, so the rejection is swallowed.
        void wc.loadURL(url).catch(() => {})
      },
      opts?.timeoutMs ?? PREVIEW_NAV_TIMEOUT_MS
    )
    record.session.url = wc.getURL() || url
    record.session.lastActiveAt = Date.now()
    this.emitChanged(record.session)
    return {
      url: record.session.url ?? url,
      ready: outcome.ready,
      errored: outcome.errored,
      title: wc.getTitle()
    }
  }

  /** Reload the session's current page. */
  async reload(
    sessionId: string,
    opts?: { timeoutMs?: number }
  ): Promise<{ url: string; ready: boolean; errored: boolean; title: string }> {
    const record = this.liveViewOrThrow(sessionId, 'reload')
    const wc = record.view!.webContents
    const outcome = await this.performLoad(
      wc,
      () => wc.reload(),
      opts?.timeoutMs ?? PREVIEW_NAV_TIMEOUT_MS
    )
    record.session.url = wc.getURL() || record.session.url
    record.session.lastActiveAt = Date.now()
    this.emitChanged(record.session)
    return {
      url: record.session.url ?? '',
      ready: outcome.ready,
      errored: outcome.errored,
      title: wc.getTitle()
    }
  }

  /**
   * Bounded post-action settle for agent input (WS18-4). Reuses `performLoad`'s
   * did-finish-load wiring with a no-op trigger: if the input the caller just
   * dispatched navigated the page, this resolves when the load completes;
   * otherwise it resolves after `timeoutMs`. One mechanism, shared with
   * navigate/reload — not a second wait primitive. The caller dispatches first,
   * then awaits this, so an immediate follow-up screenshot sees the result.
   */
  async settle(
    sessionId: string,
    timeoutMs: number
  ): Promise<{ ready: boolean; errored: boolean }> {
    const record = this.liveViewOrThrow(sessionId, 'settle')
    const wc = record.view!.webContents
    return this.performLoad(wc, () => {}, timeoutMs)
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
   * Throws if the session has no view or the debugger isn't attached — the
   * IPC layer surfaces this to the renderer as a `no_session` / `detached`
   * PreviewError, and the user is expected to wait for `status === 'ready'`.
   */
  onCdpEvent(sessionId: string, listener: (method: string, params: unknown) => void): () => void {
    const record = this.records.get(sessionId)
    if (!record) {
      throw new Error(`[PreviewSessionManager.onCdpEvent] no session id="${sessionId}"`)
    }
    const view = record.view
    if (!view || view.webContents.isDestroyed()) {
      throw new Error(
        `[PreviewSessionManager.onCdpEvent] session id="${sessionId}" has no live view`
      )
    }
    if (!view.webContents.debugger.isAttached()) {
      throw new Error(
        `[PreviewSessionManager.onCdpEvent] session id="${sessionId}" debugger is not attached`
      )
    }
    // Electron forwards CDP events as `(event, method, params)` where the
    // first arg is the Electron Event wrapper we don't care about.
    const handler = (_event: unknown, method: string, params: unknown): void => {
      listener(method, params)
    }
    view.webContents.debugger.on('message', handler)
    return () => {
      try {
        if (!view.webContents.isDestroyed()) {
          view.webContents.debugger.removeListener('message', handler)
        }
      } catch {
        // The view may have been destroyed between subscription and
        // unsubscribe — safe to swallow, the listener is already gone.
      }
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
   * BuildCanvasRegion any time its layout changes (resize, sidebar toggle,
   * tab switch, terminal panel drag, etc.).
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
   * Show / hide the embedded view without unmounting it. Used when switching
   * top tabs (CHAT/CODE) so the user's preview disappears without losing the
   * dev-server PTY or the CDP attach.
   */
  setVisible(sessionId: string, visible: boolean): void {
    const record = this.records.get(sessionId)
    if (!record) return
    const unchanged = record.lastVisible === visible
    record.lastVisible = visible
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
   * The detach / removeChildView / close ordering for teardown lives in the
   * "Wire cleanup ordering with lifecycle invariants" card. This method only
   * owns the construction half; stop() handles the basic teardown.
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
        // Static sessions (WS14-4) mount on a dedicated partition (e.g.
        // `artifact:<id>`) so cookies / storage never leak into the app's
        // default session. Dev-server sessions leave this undefined and use the
        // default session. The caller registers protocol handlers + network
        // policy on `session.fromPartition(partition)` before start().
        ...(record.partition ? { partition: record.partition } : {})
      }
    })
    // Paint the theme's window background so page reloads (HMR full-reload)
    // don't flash white through to the "Starting preview…" fallback.
    view.setBackgroundColor(currentWindowChrome().background)
    record.view = view

    try {
      this.parentWindow.contentView.addChildView(view)
    } catch (err) {
      // If addChildView fails the view is orphaned. Drop the reference so
      // failSession doesn't try to detach a debugger that was never attached.
      record.view = null
      throw new Error(`addChildView failed: ${(err as Error).message}`)
    }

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
      const primaryMod = process.platform === 'darwin' ? input.meta : input.control
      if (primaryMod) {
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
    // navigate) restores Chromium's per-origin zoom — re-assert ours.
    view.webContents.on('did-navigate', () => this.applyZoom(record))

    try {
      await view.webContents.loadURL(url)
    } catch (err) {
      throw new Error(`loadURL failed: ${(err as Error).message}`)
    }
    this.applyZoom(record)

    // --- HMR / page-reload lifecycle listeners ---
    // Vite HMR may trigger a full page reload (location.reload()) when it can't
    // hot-swap a module. Without these listeners the WebContentsView goes blank
    // and the session manager has no idea the page is reloading, so the user
    // sees the fallback "Starting preview…" text with no recovery path.
    //
    // did-start-loading: page is navigating/reloading — keep the view visible
    //   so the last painted frame stays on screen during the brief reload.
    // did-finish-load: reload completed — re-attach the CDP debugger if it was
    //   detached during navigation, and take a fresh retention screenshot.
    // did-fail-load: reload failed — log it but keep the session ready so the
    //   user can retry or the dev server can recover on the next HMR cycle.
    // --- Renderer process crash handler ---
    // If the embedded page's renderer process crashes (bad JS from HMR, OOM,
    // GPU fault, etc.), the WebContentsView goes blank but the session stays
    // `ready` — the user sees "Starting preview…" behind the dead overlay.
    // Detect this and reload the page to recover.
    view.webContents.on('render-process-gone', (_event, details) => {
      if (view.webContents.isDestroyed()) return
      if (record.session.status !== 'ready') return

      console.warn(
        `[PreviewSession ${record.session.id}] renderer process gone: ${details.reason} (exit ${details.exitCode})`
      )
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

      // Re-attach the CDP debugger if it was dropped during navigation.
      try {
        if (!view.webContents.debugger.isAttached()) {
          view.webContents.debugger.attach('1.3')
          record.session.debuggerAttached = true
        }
      } catch {
        record.session.debuggerAttached = false
      }
      this.emitChanged(record.session)
      void this.captureRetentionScreenshot(record)
    })

    view.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
      if (view.webContents.isDestroyed()) return
      if (record.session.status !== 'ready') return
      if (errorCode !== -3) {
        console.warn(
          `[PreviewSession ${record.session.id}] did-fail-load: ${errorCode} ${errorDescription}`
        )
      }
    })

    // Attach the CDP debugger after the page has loaded. Re-check isDestroyed
    // because loadURL is awaited and the parent window may have been closed
    // between URL detection and now.
    if (view.webContents.isDestroyed()) {
      throw new Error('webContents was destroyed before debugger.attach')
    }
    try {
      if (!view.webContents.debugger.isAttached()) {
        view.webContents.debugger.attach('1.3')
      }
      record.session.debuggerAttached = true
    } catch (err) {
      throw new Error(`debugger.attach failed: ${(err as Error).message}`)
    }
  }

  /**
   * Teardown a session's `WebContentsView`. Follows the strict
   * detach → removeChildView → close ordering from WS-A §Lifecycle
   * invariants. Every step is `isDestroyed()`-guarded on both the parent
   * `BrowserWindow` and the child `WebContentsView` so partial teardown
   * states never throw past this method.
   *
   * **Force-detach timeout** (FORCE_DETACH_TIMEOUT_MS, default 500ms):
   * A safety-net timer is armed before the synchronous teardown path runs.
   * If the path completes normally (which it will in all observed cases —
   * `debugger.detach()`, `removeChildView()`, and `webContents.close()` are
   * all synchronous), the timer is cleared immediately. If the path somehow
   * blocks the event loop (wedged CDP session, Electron internal deadlock),
   * the timer fires on the next turn and force-closes the webContents,
   * preventing the main process from hanging on quit.
   *
   * **This timeout will look like dead code in review.** That is intentional.
   * The failure mode it guards against is rare, non-deterministic, and
   * catastrophic when it hits (Electron hangs indefinitely on quit with an
   * orphaned renderer process). Do not remove without an alternative guard.
   */
  private disposeView(record: InternalPreviewSessionRecord): void {
    const view = record.view
    if (!view) return
    record.view = null

    // Arm the force-detach safety net. If the synchronous teardown path below
    // completes normally, this timer is cleared before it ever fires. If it
    // doesn't, we force-close the webContents after FORCE_DETACH_TIMEOUT_MS
    // to prevent the main process from hanging. See constant comment above.
    const forceTimer = setTimeout(() => {
      try {
        if (!view.webContents.isDestroyed()) {
          view.webContents.close()
        }
      } catch {
        // Last resort — if even close() fails, Electron will GC the orphaned
        // view when the main process exits.
      }
    }, FORCE_DETACH_TIMEOUT_MS)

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

    // Normal path completed — disarm the safety net.
    clearTimeout(forceTimer)

    record.session.debuggerAttached = false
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
   * One-shot CDP screenshot. Writes the result into `session.lastScreenshotDataUri`
   * and emits `session:changed` so the renderer mirrors the latest frame. All
   * failures are swallowed — the capture loop is best-effort and must never
   * crash the session it's supposed to be safeguarding.
   */
  private async captureRetentionScreenshot(record: InternalPreviewSessionRecord): Promise<void> {
    const view = record.view
    const { session } = record
    if (!view || view.webContents.isDestroyed()) return
    if (!view.webContents.debugger.isAttached()) return
    if (session.status !== 'ready') return
    try {
      const result = (await view.webContents.debugger.sendCommand('Page.captureScreenshot', {
        format: 'jpeg',
        quality: 60
      })) as { data: string }
      if (!result?.data) return
      // Re-check status before committing — the loop may have fired during a
      // stop() that's mid-teardown, in which case we drop the frame.
      if (session.status !== 'ready') return
      session.lastScreenshotDataUri = `data:image/jpeg;base64,${result.data}`
      this.emitChanged(session)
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
