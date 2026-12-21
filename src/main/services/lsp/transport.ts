// =============================================================================
import { spawn, type ChildProcessWithoutNullStreams } from '../../platform/process'
import net from 'net'
import { recordDiagnostic } from '../../diagnostics/record'
import { createRepeatCollapser, serializeError } from '@shared/diagnostics'

const transportDrops = createRepeatCollapser(60_000)
function transportDrop(context: string, err?: unknown, data?: Record<string, unknown>): void {
  const { report, repeats } = transportDrops(context, Date.now())
  if (!report) return
  recordDiagnostic({
    level: 'debug',
    tag: 'lsp:transport',
    msg: 'a best-effort probe failed; using the fallback',
    data: {
      context,
      ...data,
      ...(repeats ? { repeats } : {}),
      ...(err !== undefined ? { error: serializeError(err) } : {})
    }
  })
}

export type LspTransportConfig = { kind: 'stdio' } | { kind: 'tcp'; host?: string; port: number }

export type TransportKind = 'stdio' | 'tcp'

export const DEFAULT_TCP_HOST = '127.0.0.1'

export interface TransportCloseEvent {
  reason: string

  failedToStart: boolean
}

export interface LspTransport {
  readonly kind: TransportKind

  write(buffer: Buffer): void

  onData(callback: (chunk: Buffer) => void): void

  onClose(callback: (event: TransportCloseEvent) => void): void

  close(): void
}

type DataCallback = (chunk: Buffer) => void
type CloseCallback = (event: TransportCloseEvent) => void

const noopData: DataCallback = () => {}
const noopClose: CloseCallback = () => {}

export interface StdioTransportOptions {
  command: string
  args: string[]
  cwd: string
  env?: NodeJS.ProcessEnv

  logTag: string

  forceKillMs?: number
}

export class StdioTransport implements LspTransport {
  readonly kind = 'stdio'
  private readonly proc: ChildProcessWithoutNullStreams
  private readonly forceKillMs: number
  private onDataCb: DataCallback = noopData
  private onCloseCb: CloseCallback = noopClose
  private closed = false

  constructor(options: StdioTransportOptions) {
    this.forceKillMs = options.forceKillMs ?? 2000

    const proc = spawn(options.command, options.args, {
      cwd: options.cwd,
      stdio: 'pipe',
      env: options.env ?? process.env
    })
    this.proc = proc

    proc.stdout.on('data', (chunk: Buffer) => {
      if (!this.closed) this.onDataCb(chunk)
    })

    proc.stderr.setEncoding('utf-8')
    proc.stderr.on('data', (chunk: string) => {
      if (chunk.trim()) {
        recordDiagnostic({
          level: 'debug',
          tag: 'lsp:transport',
          msg: 'language server stderr output',
          data: { logTag: options.logTag, text: chunk.trim() }
        })
      }
    })

    proc.stdin.on('error', (err) => {
      this.fireClose({ reason: err.message, failedToStart: false })
    })
    proc.on('error', (err) => {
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

    try {
      proc.stdin.end()
    } catch (err) {
      transportDrop('transport.ts:end', err)
    }
    try {
      proc.kill()
    } catch (err) {
      transportDrop('transport.ts:kill', err)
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

export interface TcpTransportOptions {
  host?: string
  port: number
  logTag: string
}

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

    try {
      this.socket.destroy()
    } catch (err) {
      transportDrop('transport.ts:destroy', err)
    }
  }

  private fireClose(event: TransportCloseEvent): void {
    if (this.closed) return
    this.closed = true
    this.onCloseCb(event)
  }
}

export interface CreateTransportOptions {
  transport?: LspTransportConfig
  command: string
  args: string[]
  cwd: string
  env?: NodeJS.ProcessEnv
  logTag: string
  forceKillMs?: number
}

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
