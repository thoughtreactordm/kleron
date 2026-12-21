// =============================================================================
// Language server transports — how the bytes get there
// =============================================================================
// A `LanguageServerSession` funnels every JSON-RPC frame through one duplex
// channel and never has to care what that channel is. Two exist:
//
//   - **stdio** — the server is a child process we spawned; frames go over its
//     stdin/stdout and its lifetime is ours to end.
//   - **tcp** — the server is already running somewhere and we connect to it;
//     frames go over a socket and the process on the other end is *not* ours.
//
// The seam is deliberately dumb: it moves bytes, reports when the channel goes
// away, and closes itself. Everything that differs about the two *lifecycles* —
// `processId` in `initialize`, restart-vs-reconnect, whether disposal kills the
// peer — is the session's decision, keyed off which transport it holds. What the
// transport owns is only what genuinely differs at the byte layer: how the
// channel is opened, and what "close" means for it (kill the child, or just hang
// up the socket and leave a server other clients may share).
//
// Framing is transport-agnostic and lives in `jsonRpc.ts`; nothing here touches
// it. Node-only (`child_process`, `net`) so it unit-tests without an electron
// stub — see [[vitest-no-electron-stub]].
// =============================================================================

import { spawn, type ChildProcessWithoutNullStreams } from '../../platform/process'
import net from 'net'

/**
 * How a server is reached. Serializable so a `lsp.json` entry can express it;
 * absent means `stdio`, which is why the three builtin configs stay untouched.
 */
export type LspTransportConfig = { kind: 'stdio' } | { kind: 'tcp'; host?: string; port: number }

export type TransportKind = 'stdio' | 'tcp'

/** The default host a `tcp` transport dials when the config omits one. */
export const DEFAULT_TCP_HOST = '127.0.0.1'

export interface TransportCloseEvent {
  /** Human-readable cause, folded into the session's status message and logs. */
  reason: string
  /**
   * The channel never came up — a stdio spawn error (ENOENT), or a TCP connect
   * that was refused before any data flowed. Distinct from a channel that lived
   * and then ended, because the two lead the session to different states (a
   * non-retryable `failed` vs. a restart/reconnect).
   */
  failedToStart: boolean
}

/**
 * A duplex JSON-RPC byte channel. The session writes framed messages in, reads
 * framed bytes out through `onData`, learns the channel is gone through
 * `onClose`, and ends it with `close`.
 */
export interface LspTransport {
  readonly kind: TransportKind
  /** Send raw framed bytes. May throw if the channel is already broken. */
  write(buffer: Buffer): void
  /** Register the sink for inbound bytes. Called once, synchronously, by the session. */
  onData(callback: (chunk: Buffer) => void): void
  /** Register the one-shot terminal handler. Fires at most once. */
  onClose(callback: (event: TransportCloseEvent) => void): void
  /** End our side of the channel. Idempotent. */
  close(): void
}

type DataCallback = (chunk: Buffer) => void
type CloseCallback = (event: TransportCloseEvent) => void

const noopData: DataCallback = () => {}
const noopClose: CloseCallback = () => {}

// ---------------------------------------------------------------------------
// stdio — a child process we own
// ---------------------------------------------------------------------------

export interface StdioTransportOptions {
  command: string
  args: string[]
  cwd: string
  env?: NodeJS.ProcessEnv
  /** Log tag for stderr narration; matches the session's `[lsp:<id>]`. */
  logTag: string
  /** Grace before SIGKILL after the polite stop. Injectable for tests. */
  forceKillMs?: number
}

/**
 * A pure extraction of the spawn path `LanguageServerSession` used to inline:
 * stdout → the byte sink, stderr → `debug` (a server's log stream is not a
 * Kleron fault), the spawn-error/exit terminals, and the SIGTERM→SIGKILL
 * disposal ladder. Behaviour is unchanged — this file is a move, not a rewrite.
 */
export class StdioTransport implements LspTransport {
  readonly kind = 'stdio'
  private readonly proc: ChildProcessWithoutNullStreams
  private readonly forceKillMs: number
  private onDataCb: DataCallback = noopData
  private onCloseCb: CloseCallback = noopClose
  private closed = false

  constructor(options: StdioTransportOptions) {
    this.forceKillMs = options.forceKillMs ?? 2000

    // `spawn` throws synchronously only on bad arguments; a missing binary
    // arrives asynchronously as `error` below. The session turns either into a
    // `failed` state, so this constructor is allowed to throw.
    const proc = spawn(options.command, options.args, {
      cwd: options.cwd,
      stdio: 'pipe',
      env: options.env ?? process.env
    })
    this.proc = proc

    proc.stdout.on('data', (chunk: Buffer) => {
      if (!this.closed) this.onDataCb(chunk)
    })

    // A server's stderr is its own log stream, not a fault: rust-analyzer
    // narrates its file watcher, tsserver chatters, and none of it is a warning
    // to raise here. So it goes to `debug`, the level of a `window/logMessage`.
    proc.stderr.setEncoding('utf-8')
    proc.stderr.on('data', (chunk: string) => {
      if (chunk.trim()) console.debug(`[lsp:${options.logTag}]`, chunk.trim())
    })

    proc.stdin.on('error', (err) => {
      this.fireClose({ reason: err.message, failedToStart: false })
    })
    proc.on('error', (err) => {
      // Spawn-time failure (ENOENT for a server that is not installed) arrives
      // here rather than as a throw, and is not worth retrying.
      this.fireClose({ reason: err.message, failedToStart: true })
    })
    proc.on('exit', (code, signal) => {
      this.fireClose({
        reason: `exited${code === null ? '' : ` with code ${code}`}${signal ? ` (${signal})` : ''}`,
        failedToStart: false
      })
    })
  }

  write(buffer: Buffer): void {
    if (this.closed) return
    this.proc.stdin.write(buffer)
  }

  onData(callback: DataCallback): void {
    this.onDataCb = callback
  }

  onClose(callback: CloseCallback): void {
    this.onCloseCb = callback
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    const proc = this.proc
    if (proc.killed) return
    // Ask politely, then insist. Closing stdin is the signal every LSP server
    // treats as "we are done"; a server mid-index ignores SIGTERM for a while
    // and would otherwise outlive the app.
    try {
      proc.stdin.end()
    } catch {
      // Pipe is already gone; the kill below is what matters.
    }
    try {
      proc.kill()
    } catch {
      // Already exited.
    }
    const force = setTimeout(() => {
      if (!proc.killed) proc.kill('SIGKILL')
    }, this.forceKillMs)
    force.unref?.()
  }

  private fireClose(event: TransportCloseEvent): void {
    if (this.closed) return
    this.closed = true
    this.onCloseCb(event)
  }
}

// ---------------------------------------------------------------------------
// tcp — a server we merely connect to
// ---------------------------------------------------------------------------

export interface TcpTransportOptions {
  host?: string
  port: number
  logTag: string
}

/**
 * A socket to a language server someone else is running. The `MessageStream` on
 * the far side of `onData` is byte-identical to the stdio path's — framing does
 * not know or care that a socket replaced a pipe.
 *
 * Two things it must *not* do, both because the peer is not ours: it does not
 * log a refused connection (an offline peer is the expected steady state, and
 * logging every retry would be a flood), and `close` hangs up our end only —
 * there is no process to kill and no `exit` to send that would take the server
 * down for its other clients.
 */
export class TcpTransport implements LspTransport {
  readonly kind = 'tcp'
  private readonly socket: net.Socket
  private onDataCb: DataCallback = noopData
  private onCloseCb: CloseCallback = noopClose
  private closed = false
  private connected = false

  constructor(options: TcpTransportOptions) {
    const socket = net.connect({ host: options.host ?? DEFAULT_TCP_HOST, port: options.port })
    this.socket = socket

    socket.on('connect', () => {
      this.connected = true
    })
    socket.on('data', (chunk: Buffer) => {
      if (!this.closed) this.onDataCb(chunk)
    })
    socket.on('error', (err) => {
      // Deliberately not logged: ECONNREFUSED while the peer is offline is the
      // steady state the session renders as `waiting`, not an error to narrate.
      this.fireClose({ reason: err.message, failedToStart: !this.connected })
    })
    socket.on('close', () => {
      this.fireClose({ reason: 'connection closed', failedToStart: !this.connected })
    })
  }

  write(buffer: Buffer): void {
    if (this.closed) return
    this.socket.write(buffer)
  }

  onData(callback: DataCallback): void {
    this.onDataCb = callback
  }

  onClose(callback: CloseCallback): void {
    this.onCloseCb = callback
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    // Our end only. We did not spawn the peer, so there is nothing to kill — a
    // shared server keeps serving whoever else is connected.
    try {
      this.socket.destroy()
    } catch {
      // Already torn down.
    }
  }

  private fireClose(event: TransportCloseEvent): void {
    if (this.closed) return
    this.closed = true
    this.onCloseCb(event)
  }
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

export interface CreateTransportOptions {
  /** Absent or `{ kind: 'stdio' }` selects the spawn path. */
  transport?: LspTransportConfig
  command: string
  args: string[]
  cwd: string
  env?: NodeJS.ProcessEnv
  logTag: string
  forceKillMs?: number
}

/** Build the transport a config asks for; `stdio` when it asks for nothing. */
export function createTransport(options: CreateTransportOptions): LspTransport {
  if (options.transport?.kind === 'tcp') {
    return new TcpTransport({
      host: options.transport.host,
      port: options.transport.port,
      logTag: options.logTag
    })
  }
  return new StdioTransport({
    command: options.command,
    args: options.args,
    cwd: options.cwd,
    env: options.env,
    logTag: options.logTag,
    forceKillMs: options.forceKillMs
  })
}
