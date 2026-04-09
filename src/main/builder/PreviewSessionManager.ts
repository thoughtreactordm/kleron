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
    this.records.set(session.id, { session, cleanupRunning: null })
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
        session.status = 'ready'
        session.lastActiveAt = Date.now()
        this.emit('session:url-detected', { session, url })
        this.emitChanged(session)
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
        session.status = 'crashed'
        session.lastErrorLog = detector.getLogTail()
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

    if (record.cleanupRunning) {
      try {
        record.cleanupRunning()
      } catch {
        // Cleanup hooks must never throw past stop()
      }
      record.cleanupRunning = null
    }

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
  // CDP escape hatch — owned by "Mount WebContentsView + wire CDP" card
  // ---------------------------------------------------------------------------

  sendCommand<T = unknown>(sessionId: string, method: string, params?: object): Promise<T> {
    void sessionId
    void method
    void params
    notImplemented(
      'sendCommand',
      'Mount WebContentsView + wire CDP debugger attach with lifecycle invariants'
    )
  }

  // ---------------------------------------------------------------------------
  // Mount surface — owned by "Mount WebContentsView + wire CDP" card
  // ---------------------------------------------------------------------------

  setBounds(
    sessionId: string,
    bounds: { x: number; y: number; width: number; height: number }
  ): void {
    void sessionId
    void bounds
    notImplemented(
      'setBounds',
      'Mount WebContentsView + wire CDP debugger attach with lifecycle invariants'
    )
  }

  setVisible(sessionId: string, visible: boolean): void {
    void sessionId
    void visible
    notImplemented(
      'setVisible',
      'Mount WebContentsView + wire CDP debugger attach with lifecycle invariants'
    )
  }

  // ---------------------------------------------------------------------------
  // Internal helpers
  // ---------------------------------------------------------------------------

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
