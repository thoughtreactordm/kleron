// =============================================================================
// Phase X — Builder Mode — PreviewSessionManager
// =============================================================================
// The single authority for preview-session lifecycle across all worktrees.
// Per WS-A spec (resolved OQ#1, 2026-04-09) all Builder Mode main-process
// code lives under src/main/builder/.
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
// Methods that belong to OTHER workstream cards intentionally throw
// `notImplemented(...)` with a pointer to their owning card. They are present
// here only so the interface compiles end-to-end and downstream PRs can land.
//
// **The spike at src/main/spike/builderSpike.ts is left in place for now.**
// Its replacement is gated on the "Mount WebContentsView + wire CDP" and
// "Wire cleanup ordering" cards landing — both of which depend on this
// skeleton being in main first. Once those merge, the spike + its IPC
// handlers in src/main/index.ts can be deleted.
//
// Reference: WS-A — Preview Session Layer §Architecture, §Lifecycle invariants.
// =============================================================================

import { EventEmitter } from 'events'
import { randomUUID } from 'crypto'
import { execFileSync } from 'child_process'
import pty from 'node-pty'
import { BrowserWindow, WebContentsView } from 'electron'
import { ptyRegistry } from '../services/ptyRegistry'
import { createPreviewUrlDetector } from './previewUrlDetector'
import { detectSupport as detectSupportFn } from './previewSupportDetection'
import type {
  PreviewSession,
  ProjectSupport,
  CreatePreviewSessionOptions,
  PreviewFailure
} from '@shared/builder/preview'

/** How long to wait for a localhost URL after PTY spawn before giving up. */
const URL_DETECTION_TIMEOUT_MS = 30_000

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

function notImplemented(method: string, owningCard: string): never {
  throw new Error(
    `[PreviewSessionManager.${method}] not implemented in this card. ` +
      `Owning card: "${owningCard}". Skeleton stub will be replaced when that card lands.`
  )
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
   */
  create(opts: CreatePreviewSessionOptions): PreviewSession {
    const now = Date.now()
    const session: PreviewSession = {
      id: randomUUID(),
      worktreeId: opts.worktreeId,
      projectRoot: opts.projectRoot,
      projectSupport: opts.projectSupport ?? {
        ...DEFAULT_PROJECT_SUPPORT,
        devCommand: opts.devCommand
      },
      status: 'idle',
      devServerPtyId: null,
      url: null,
      debuggerAttached: false,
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
      screenshotInterval: null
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

    const devCommand = session.projectSupport.devCommand
    if (!devCommand || devCommand.trim().length === 0) {
      this.failSession(record, {
        reason: 'no-dev-command',
        message: 'No dev command resolved for this project. Configure builder.devCommand or rely on supported-project detection (not yet implemented).'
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
    const shell = resolveShellForDevServer()
    const isPwsh = shell === 'pwsh' || shell === 'powershell.exe'
    const spawnArgs = isPwsh ? ['-NoLogo', '-Command', devCommand] : ['-c', devCommand]

    let term: ReturnType<typeof pty.spawn>
    try {
      term = pty.spawn(shell, spawnArgs, {
        name: 'xterm-color',
        cols: 120,
        rows: 30,
        cwd: session.projectRoot,
        env: process.env as Record<string, string>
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
          () => {
            if (session.status === 'starting') {
              session.status = 'ready'
              session.lastActiveAt = Date.now()
              this.emitChanged(session)
              // Kick off the retention screenshot loop so that if the dev
              // server later dies we have a recent frame to render in the
              // crashed state. Fires immediately + every interval while ready.
              this.startScreenshotCapture(record)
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
   * Tear down a session. Idempotent per WS-A lifecycle invariants —
   * `stop()` on an already-stopped session must return success quietly.
   *
   * The full cleanup-ordering invariant (debugger.detach → removeChildView →
   * webContents.close) lands with the "Wire cleanup ordering" card. This
   * skeleton handles the PTY half only.
   */
  async stop(sessionId: string): Promise<void> {
    const record = this.records.get(sessionId)
    if (!record) return // idempotent: missing session is fine
    const { session } = record

    if (session.status === 'stopped') return // idempotent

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
    // is the load-bearing invariant from WS-A §Lifecycle invariants — the
    // next card hardens it with idempotency, force-detach timeout, and
    // close/before-quit hook wiring.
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

  /** Fire-and-forget cleanup of every session, used by main-window close hooks. */
  async stopAll(): Promise<void> {
    const ids = Array.from(this.records.keys())
    await Promise.all(ids.map((id) => this.stop(id).catch(() => {})))
  }

  // ---------------------------------------------------------------------------
  // Sleep / Wake — owned by "Implement sleep/wake + concurrent-session cap" card
  // ---------------------------------------------------------------------------

  sleep(sessionId: string): Promise<void> {
    void sessionId
    notImplemented('sleep', 'Implement sleep/wake + concurrent-session cap enforcement')
  }

  wake(sessionId: string): Promise<PreviewSession> {
    void sessionId
    notImplemented('wake', 'Implement sleep/wake + concurrent-session cap enforcement')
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
  // CDP escape hatch
  // ---------------------------------------------------------------------------

  /**
   * Raw passthrough to `webContents.debugger.sendCommand`. WS-C will build
   * typed wrappers (`builder:inspect:*`) on top; WS-A only owns the primitive.
   *
   * Throws if the session has no view, the view has been destroyed, or the
   * debugger isn't attached. The renderer is expected to wait for
   * `session:changed` → status === 'ready' before calling this.
   */
  async sendCommand<T = unknown>(
    sessionId: string,
    method: string,
    params?: object
  ): Promise<T> {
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
    return view.webContents.debugger.sendCommand(method, params) as Promise<T>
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
      // Round to integer pixels — Electron's setBounds requires integers.
      view.setBounds({
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.round(bounds.width),
        height: Math.round(bounds.height)
      })
    } catch {
      // setBounds throws if the view has been removed mid-call. Safe to swallow —
      // the next setBounds (or session teardown) will reconcile state.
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
    record.lastVisible = visible
    const view = record.view
    if (!view || view.webContents.isDestroyed()) return
    try {
      view.setVisible(visible)
    } catch {
      // Same rationale as setBounds — never throw past the IPC boundary.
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
   * and **no preload** so the page cannot reach into AllUrBase's preload
   * bridge. CDP commands originate from main, never from the preview's
   * page context.
   *
   * The detach / removeChildView / close ordering for teardown lives in the
   * "Wire cleanup ordering with lifecycle invariants" card. This method only
   * owns the construction half; stop() handles the basic teardown.
   */
  private async mountSessionView(
    record: InternalPreviewSessionRecord,
    url: string
  ): Promise<void> {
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
        contextIsolation: true
      }
    })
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
      view.setBounds({
        x: Math.round(initialBounds.x),
        y: Math.round(initialBounds.y),
        width: Math.round(initialBounds.width),
        height: Math.round(initialBounds.height)
      })
      view.setVisible(record.lastVisible)
    } catch {
      // Non-fatal — bounds may not yet be valid; renderer will push an update.
    }

    try {
      await view.webContents.loadURL(url)
    } catch (err) {
      throw new Error(`loadURL failed: ${(err as Error).message}`)
    }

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
   * Best-effort teardown of a session's `WebContentsView`. Follows the
   * detach → removeChildView → close ordering from the WS-A lifecycle
   * invariants — every step is `isDestroyed`-guarded so partial teardown
   * states never throw past this method.
   *
   * The full hardening pass (idempotent stop hooks, force-detach timeout,
   * window-close + before-quit wiring) lives in the next WS-A card. This
   * method exists so stop() can do the right basic ordering today without
   * blocking on that card.
   */
  private disposeView(record: InternalPreviewSessionRecord): void {
    const view = record.view
    if (!view) return
    record.view = null

    try {
      if (!view.webContents.isDestroyed() && view.webContents.debugger.isAttached()) {
        view.webContents.debugger.detach()
      }
    } catch {
      // Detach failures are logged by Electron; do not let them halt teardown.
    }

    try {
      if (this.parentWindow && !this.parentWindow.isDestroyed()) {
        this.parentWindow.contentView.removeChildView(view)
      }
    } catch {
      // removeChildView throws if the view was never attached or the parent
      // is mid-destruction — safe to ignore.
    }

    try {
      if (!view.webContents.isDestroyed()) {
        view.webContents.close()
      }
    } catch {
      // close() throws on already-closed contents.
    }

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
  private async captureRetentionScreenshot(
    record: InternalPreviewSessionRecord
  ): Promise<void> {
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
    this.emit('session:failed', { session, failure })
    this.emitChanged(session)
  }
}

/**
 * Resolve the shell to use for spawning a dev server. Mirrors the resolution
 * order used by terminal:spawn in src/main/index.ts (pwsh → powershell.exe on
 * Windows, bash elsewhere) so dev servers behave the same as if the user had
 * typed the command into a normal terminal tab.
 *
 * Kept inline rather than imported to avoid coupling the manager to
 * src/main/index.ts during the skeleton phase. Will be unified with the
 * terminal handler when the IPC scaffolding card lands.
 */
function resolveShellForDevServer(): string {
  if (process.platform === 'win32') {
    try {
      execFileSync('pwsh', ['--version'], { stdio: 'ignore' })
      return 'pwsh'
    } catch {
      return 'powershell.exe'
    }
  }
  return 'bash'
}

/** Singleton — constructed lazily so tests can substitute their own instance. */
let _instance: PreviewSessionManager | null = null
export function getPreviewSessionManager(): PreviewSessionManager {
  if (!_instance) _instance = new PreviewSessionManager()
  return _instance
}
