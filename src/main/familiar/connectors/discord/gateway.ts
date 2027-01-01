// Discord's Gateway over the global WebSocket: identify, heartbeat, resume and backed-off
// reconnects.
// Reconnecting stays quiet until it has failed for 5 minutes.
import { recordDiagnostic } from '../../../diagnostics/record'
import { serializeError } from '@shared/diagnostics'
import { errorMessage } from '../../../../shared/errorStrategy'
import type { ConnectorStatus } from '../types'
import { isHttpError } from './rest'

export const GATEWAY_INTENTS = (1 << 0) | (1 << 9) | (1 << 15)

const RECONNECT_BASE_MS = 1_000
const RECONNECT_CAP_MS = 60_000

export const RECONNECT_QUIET_MS = 5 * 60_000

const RESUME_CLOSE = 4000

const BAD_TOKEN =
  'Discord refused the bot token. Paste a fresh one in Settings → Familiars → Chat app.'

const FATAL_CLOSES: Record<number, string> = {
  4004: BAD_TOKEN,
  4010: 'Discord rejected the shard settings.',
  4011: 'Discord wants this bot sharded, which Kleron does not do.',
  4012: 'Discord no longer supports this gateway version.',
  4013: 'Discord rejected the gateway intents.',
  4014: 'Turn on the Message Content intent for the bot in the Discord Developer Portal (Bot → Privileged Gateway Intents).'
}

/** Close codes after which the session can't be resumed, only identified afresh. */
const NO_RESUME = new Set([4007, 4009])

export interface GatewaySocket {
  send(data: string): void
  close(code?: number, reason?: string): void
  onmessage: ((ev: { data: unknown }) => void) | null
  onclose: ((ev: { code: number; reason?: string }) => void) | null
  onerror: ((ev: unknown) => void) | null
}

export type SocketFactory = (url: string) => GatewaySocket

export interface GatewayDeps {
  token: string

  gatewayUrl: () => Promise<string>

  onDispatch: (type: string, data: unknown) => void
  socket?: SocketFactory
  random?: () => number
  now?: () => number
}

interface Payload {
  op: number
  d?: unknown
  s?: number | null
  t?: string | null
}

type Mode = 'identify' | 'resume'

export class DiscordGateway {
  private ws: GatewaySocket | null = null
  private url: string | null = null
  private seq: number | null = null
  private sessionId: string | null = null
  private resumeUrl: string | null = null
  private acked = true
  private beatTimer: ReturnType<typeof setTimeout> | null = null
  private beatInterval: ReturnType<typeof setInterval> | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private attempts = 0

  private failingSince: number | null = null
  private state: 'idle' | 'connecting' | 'connected' | 'error' | 'stopped' = 'idle'
  private fatal: string | null = null
  private lastFailure: string | null = null
  private first: { resolve: () => void; reject: (err: Error) => void } | null = null
  private readonly socket: SocketFactory
  private readonly random: () => number
  private readonly now: () => number

  constructor(private readonly deps: GatewayDeps) {
    this.socket = deps.socket ?? ((url) => new WebSocket(url) as unknown as GatewaySocket)
    this.random = deps.random ?? Math.random
    this.now = deps.now ?? Date.now
  }

  connect(): Promise<void> {
    if (this.state !== 'idle') return Promise.resolve()
    this.state = 'connecting'
    const settled = new Promise<void>((resolve, reject) => (this.first = { resolve, reject }))
    void this.open('identify')
    return settled
  }

  stop(): void {
    this.state = 'stopped'
    this.clearTimers()
    const ws = this.ws
    this.ws = null
    ws?.close(1000)
    this.settle()
  }

  status(): ConnectorStatus {
    switch (this.state) {
      case 'connected':
        return { state: 'connected' }
      case 'error':
        return { state: 'error', message: this.fatal ?? 'Discord stopped the session.' }
      case 'connecting':
        if (this.failingSince !== null && this.now() - this.failingSince >= RECONNECT_QUIET_MS) {
          return {
            state: 'error',
            message: `Kleron hasn't reached Discord for 5 minutes${this.lastFailure ? ` (${this.lastFailure})` : ''}. Still retrying.`
          }
        }
        return { state: 'connecting' }
      default:
        return { state: 'off' }
    }
  }

  private async open(mode: Mode): Promise<void> {
    if (this.ended()) return
    let base: string
    try {
      base = mode === 'resume' && this.resumeUrl ? this.resumeUrl : await this.gatewayUrl()
    } catch (err) {
      if (isHttpError(err, 401)) return this.fail(BAD_TOKEN)
      return this.retry('identify', errorMessage(err))
    }

    if (this.ended()) return
    const ws = this.socket(`${base.replace(/\/+$/, '')}/?v=10&encoding=json`)
    this.ws = ws
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return
      let payload: Payload
      try {
        payload = JSON.parse(String(ev.data)) as Payload
      } catch {
        // a gateway frame that isn't JSON; per-message, so ignored rather than logged
        return
      }
      this.handle(payload, mode)
    }
    ws.onclose = (ev) => {
      if (this.ws !== ws) return
      this.ws = null
      this.clearTimers()
      if (this.state === 'stopped') return
      const fatal = FATAL_CLOSES[ev.code]
      if (fatal) return this.fail(fatal)
      if (NO_RESUME.has(ev.code)) this.sessionId = null
      this.retry(this.sessionId ? 'resume' : 'identify', `closed ${ev.code}`)
    }
    ws.onerror = () => {}
  }

  private async gatewayUrl(): Promise<string> {
    this.url ??= await this.deps.gatewayUrl()
    return this.url
  }

  private handle(p: Payload, mode: Mode): void {
    if (typeof p.s === 'number') this.seq = p.s
    switch (p.op) {
      case 10:
        return this.hello((p.d as { heartbeat_interval: number }).heartbeat_interval, mode)
      case 11:
        this.acked = true
        return
      case 1:
        return this.send(1, this.seq)
      case 7:
        return this.ws?.close(RESUME_CLOSE)
      case 9:
        return this.invalidSession(p.d === true)
      case 0:
        if (p.t === 'READY') {
          const d = p.d as { session_id: string; resume_gateway_url: string }
          this.sessionId = d.session_id
          this.resumeUrl = d.resume_gateway_url
          this.connected()
        } else if (p.t === 'RESUMED') {
          this.connected()
        }
        if (p.t) this.deps.onDispatch(p.t, p.d)
        return
    }
  }

  private hello(interval: number, mode: Mode): void {
    this.acked = true
    this.clearTimers()
    this.beatTimer = setTimeout(() => {
      this.beat()
      this.beatInterval = setInterval(() => this.beat(), interval)
    }, interval * this.random())
    if (mode === 'resume' && this.sessionId) {
      this.send(6, { token: this.deps.token, session_id: this.sessionId, seq: this.seq })
    } else {
      this.send(2, {
        token: this.deps.token,
        intents: GATEWAY_INTENTS,
        properties: { os: process.platform, browser: 'kleron', device: 'kleron' }
      })
    }
  }

  private beat(): void {
    if (!this.acked) {
      // No ack since the last beat: a zombie connection. Drop it and resume.
      this.lastFailure = 'heartbeat not acknowledged'
      this.ws?.close(RESUME_CLOSE)
      return
    }
    this.acked = false
    this.send(1, this.seq)
  }

  /** op 9. Discord asks for a 1–5 s wait before trying again. */
  private invalidSession(resumable: boolean): void {
    if (!resumable) {
      this.sessionId = null
      this.seq = null
    }
    const ws = this.ws
    this.ws = null
    this.clearTimers()
    ws?.close(resumable ? RESUME_CLOSE : 1000)
    this.retryTimer = setTimeout(
      () => void this.open(resumable ? 'resume' : 'identify'),
      1000 + this.random() * 4000
    )
  }

  private connected(): void {
    this.state = 'connected'
    this.attempts = 0
    this.failingSince = null
    this.lastFailure = null
    this.settle()
  }

  private retry(mode: Mode, why: string): void {
    if (this.ended()) return
    this.state = 'connecting'
    this.lastFailure = why
    this.failingSince ??= this.now()
    const ceiling = Math.min(RECONNECT_CAP_MS, RECONNECT_BASE_MS * 2 ** this.attempts)
    this.attempts++
    const delay = ceiling / 2 + (ceiling / 2) * this.random()
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = setTimeout(() => void this.open(mode), delay)
    this.settle()
  }

  private fail(message: string): void {
    this.state = 'error'
    this.fatal = message
    this.clearTimers()
    recordDiagnostic({
      level: 'warn',
      tag: 'familiar',
      msg: 'discord gateway stopped',
      data: { error: serializeError(message) }
    })
    const first = this.first
    this.first = null
    first?.reject(new Error(message))
  }

  private ended(): boolean {
    return this.state === 'stopped' || this.state === 'error'
  }

  private settle(): void {
    const first = this.first
    this.first = null
    first?.resolve()
  }

  private send(op: number, d: unknown): void {
    this.ws?.send(JSON.stringify({ op, d }))
  }

  private clearTimers(): void {
    if (this.beatTimer) clearTimeout(this.beatTimer)
    if (this.beatInterval) clearInterval(this.beatInterval)
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.beatTimer = this.beatInterval = this.retryTimer = null
  }
}
