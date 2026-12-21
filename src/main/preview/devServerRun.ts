// =============================================================================
// devServerRun — one dev-server spawn ("run") of a preview session (WS18-8, D8)
// =============================================================================
// Every start() of a session is a new run with its own id. A restart from
// `crashed` used to share one `preview:<id>` registry key and one set of PTY
// callbacks across runs, so the first run's exit could fail the second run,
// delete its registry entry, and its URL detector could mount a second view.
//
// A run owns its PTY listeners, URL detector and detection watchdog. Its hooks
// fire only while it is still the session's current run, and it removes its
// registry entry only if the entry is still its own PTY.
//
// Electron-free (node-pty is only a type here) so the gating is unit-tested
// with a fake PTY.
// =============================================================================

import { execFile } from '../platform/process'
import { createPreviewUrlDetector, type PreviewUrlDetector } from './previewUrlDetector'

interface Disposable {
  dispose(): void
}

/** The slice of node-pty's IPty a run needs. */
export interface RunPty {
  readonly pid: number
  onData(listener: (chunk: string) => void): Disposable
  onExit(listener: (event: { exitCode: number }) => void): Disposable
  kill(signal?: string): void
}

/** The slice of the shared ptyRegistry a run touches. */
export interface RunRegistry<T> {
  get(id: string): T | undefined
  set(id: string, term: T): unknown
  delete(id: string): unknown
}

export interface DevServerRunOptions<T extends RunPty> {
  runId: number
  ptyId: string
  term: T
  registry: RunRegistry<T>
  /** True while this run is the session's current one (its id matches). */
  isCurrent: () => boolean
  urlTimeoutMs: number
  /** First localhost URL in the output. Current runs only. */
  onUrl: (url: string) => void
  /** The PTY exited on its own. Current runs only; the run is already released. */
  onExit: (exitCode: number) => void
  /** No URL appeared within `urlTimeoutMs`. Current runs only. */
  onUrlTimeout: () => void
  /** The output reported a port conflict and no URL followed. Current runs only. */
  onPortInUse: (port: number | null) => void
}

export class DevServerRun<T extends RunPty = RunPty> {
  readonly runId: number
  readonly ptyId: string
  private readonly opts: DevServerRunOptions<T>
  private readonly detector: PreviewUrlDetector
  private readonly listeners: Disposable[]
  private readonly watchdog: ReturnType<typeof setTimeout>
  private released = false

  constructor(opts: DevServerRunOptions<T>) {
    this.opts = opts
    this.runId = opts.runId
    this.ptyId = opts.ptyId
    opts.registry.set(opts.ptyId, opts.term)
    this.detector = createPreviewUrlDetector({
      onUrl: (url) => {
        if (this.live()) opts.onUrl(url)
      },
      onPortInUse: (port) => {
        if (this.live()) opts.onPortInUse(port)
      }
    })
    this.listeners = [
      opts.term.onData((chunk) => {
        if (!this.released) this.detector.feed(chunk)
      }),
      opts.term.onExit(({ exitCode }) => {
        const current = this.live()
        this.release()
        if (current) opts.onExit(exitCode)
      })
    ]
    this.watchdog = setTimeout(() => {
      if (this.live() && !this.detector.hasMatched()) opts.onUrlTimeout()
    }, opts.urlTimeoutMs)
  }

  /** Still listening, and still the session's current run. */
  live(): boolean {
    return !this.released && this.opts.isCurrent()
  }

  /** The last ~2 KB of dev-server output (kept after release). */
  logTail(): string {
    return this.detector.getLogTail()
  }

  /** The port conflict printed before any URL, or null (kept after release). */
  portConflict(): { port: number | null } | null {
    return this.detector.getPortConflict()
  }

  /**
   * Stop listening (watchdog, PTY callbacks, detector) and drop the registry
   * entry if it is still this run's PTY. Leaves the process alone. Idempotent.
   */
  release(): void {
    if (this.released) return
    this.released = true
    clearTimeout(this.watchdog)
    for (const listener of this.listeners) listener.dispose()
    this.detector.dispose()
    if (this.opts.registry.get(this.ptyId) === this.opts.term) {
      this.opts.registry.delete(this.ptyId)
    }
  }

  /** Release, then take the dev server and its children down. */
  kill(): void {
    this.release()
    killProcessTree(this.opts.term)
  }
}

/**
 * Kill a PTY's whole process tree (C10). node-pty's kill() signals only the
 * shell: Linux usually takes the job down with the terminal, but nothing
 * guarantees a dev server's children follow on macOS. The shell runs the
 * command with `-c` (no job control), so the tree shares the shell's process
 * group, and the shell leads it (node-pty spawns it with setsid). On Windows,
 * taskkill /T walks the tree.
 */
export function killProcessTree(term: RunPty, platform: NodeJS.Platform = process.platform): void {
  if (platform === 'win32') {
    execFile('taskkill', ['/pid', String(term.pid), '/T', '/F'], () => {
      // Best effort: the process may already be gone.
    })
  } else {
    try {
      process.kill(-term.pid, 'SIGTERM')
    } catch {
      // No such group (already exited, or not a group leader); kill() below.
    }
  }
  try {
    term.kill()
  } catch {
    // Already dead.
  }
}
