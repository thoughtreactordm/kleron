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
import { serializeError } from '@shared/diagnostics'
import { recordDiagnostic } from '../diagnostics/record'
import { startScreenshotCapture, stopScreenshotCapture } from './previewRetention'
import type { PreviewViewHost } from './PreviewViewHost'
import {
  getActiveTab,
  syncRecordFromTabs,
  type InternalPreviewSessionRecord,
  type PreviewSessionEvents
} from './previewSessionRecord'

const URL_DETECTION_TIMEOUT_MS = 30_000

type LifecycleEvents = Omit<PreviewSessionEvents, 'failSession'>

export class PreviewServerLifecycle {
  private readonly pendingWakes = new Map<string, Promise<PreviewSession>>()

  constructor(
    private readonly records: Map<string, InternalPreviewSessionRecord>,
    private readonly view: PreviewViewHost,
    private readonly events: LifecycleEvents
  ) {}

  pruneStopped(projectRoot: string): void {
    for (const [id, record] of this.records) {
      const { session } = record
      if (session.kind !== 'dev-server' || session.projectRoot !== projectRoot) continue
      if (session.status === 'stopped' && !record.stopping) this.records.delete(id)
    }
  }

  async start(sessionId: string): Promise<PreviewSession> {
    const record = this.records.get(sessionId)
    if (!record) {
      throw new Error(`[PreviewSessionManager.start] no session with id="${sessionId}"`)
    }
    const { session } = record

    if (session.status !== 'idle' && session.status !== 'stopped' && session.status !== 'crashed') {
      return session
    }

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
   * Mount the view and attach the debugger before flipping to `ready`, so nobody sees a `ready`
   * session without a view. Every continuation re-checks the run, because a stop or restart can
   * land mid-mount.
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

        startScreenshotCapture(record)

        await this.enforceSessionCap(session.id).catch((err) => {
          recordDiagnostic({
            level: 'warn',
            tag: 'preview:lifecycle',
            msg: 'could not enforce the preview session cap',
            data: { sessionId: session.id, error: serializeError(err) }
          })
        })
      },
      (err: Error) => {
        // A stop or restart during the mount rejects loadURL; that is not a crash of the current run.
        if (!run.live() || session.status !== 'starting') return
        this.failSession(record, {
          reason: 'mount-error',
          message: `Failed to mount preview view: ${err.message}`,
          ptyTail: run.logTail()
        })
      }
    )
  }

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

      // A server that dies on a taken port usually exits before the detector's settle window reports
      // the conflict.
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
      // Stop the retention loop before disposing the view so a capture can't race a destroyed
      // webContents; the last frame stays on the record.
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

    const runId = ++record.runId
    try {
      await this.view.mount(record, staticUrl)
    } catch (err) {
      // A stop or restart during the mount rejects loadURL; that is not a crash of the current run.
      if (record.runId !== runId || session.status !== 'starting') return session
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

    if (record.runId !== runId || session.status !== 'starting') return session

    session.url = staticUrl
    session.status = 'ready'
    session.lastActiveAt = Date.now()
    this.events.emitChanged(session)

    startScreenshotCapture(record)

    return session
  }

  /**
   * Idempotent: window close and before-quit can fire back to back, and stopping makes teardown
   * run once. Order matters: stop the capture loop, release the run, dispose the view, kill the
   * dev server, then broadcast stopped.
   */
  async stop(sessionId: string): Promise<void> {
    const record = this.records.get(sessionId)
    if (!record) return
    const { session } = record

    if (session.status === 'stopped') return
    if (record.stopping) return
    record.stopping = true

    try {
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

  async restart(sessionId: string): Promise<PreviewSession> {
    await this.stop(sessionId)
    const record = this.records.get(sessionId)
    if (!record) {
      throw new Error(`[PreviewSessionManager.restart] no session with id="${sessionId}"`)
    }

    record.session.status = 'idle'
    return this.start(sessionId)
  }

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

  async stopByProjectRoot(projectRoot: string): Promise<void> {
    for (const record of this.records.values()) {
      if (record.session.projectRoot && sameLocalPath(record.session.projectRoot, projectRoot)) {
        await this.stop(record.session.id)
      }
    }
  }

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

      // A stop, restart or crash may have landed during the mount. Each of those disposes the view
      // itself; just never overwrite it with `ready`.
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
   * Only dev-server sessions count toward the cap, on either side. A static session owns no server
   * and nothing wakes a slept one, so counting it left open artifact panels blank for good.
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

    const excess = readySessions.length - (cap - 1)
    for (let i = 0; i < excess; i++) {
      await this.sleep(readySessions[i].session.id)
    }
  }

  failSession(record: InternalPreviewSessionRecord, failure: PreviewFailure): void {
    const { session } = record
    record.lastFailure = failure

    const run = record.run
    record.run = null
    run?.kill()
    session.devServerPtyId = null
    session.lastErrorLog = failure.ptyTail ?? session.lastErrorLog

    // Without a terminal status the renderer shows "Starting preview…" forever. Also tear down a
    // partially mounted view, so a failed loadURL doesn't leak a WebContentsView or debugger.
    stopScreenshotCapture(record)
    this.view.disposeAll(record)
    session.status = 'crashed'
    session.lastActiveAt = Date.now()
    this.events.emit('session:failed', { session, failure })
    this.events.emitChanged(session)
  }
}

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
