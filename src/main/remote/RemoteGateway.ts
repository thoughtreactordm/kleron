/**
 * The Kleron Remote gateway (spec-kleron-remote §3.1, R0-2 → R0-4).
 *
 * An HTTP server on `127.0.0.1` only, following the loopback pattern in
 * `KleronMcpService` but with its own auth. It serves three things to a paired
 * device: `POST /pair`, `POST /rpc` (the shim's `invoke`/`send`, §3.3) and
 * `GET /events` (the broadcast tap as SSE, D8).
 *
 * **It never binds a LAN or public interface** (D1). Reaching it from a phone
 * means putting the loopback port on a tailnet yourself; the gateway has no
 * code that can widen its own reach, which is what makes D2 ("never public")
 * hold here without a Funnel check to get wrong.
 *
 * Authorisation is one decision, taken in `src/shared/remote/allowlist.ts`
 * (D15), and this module is the only caller. Nothing here decides what a
 * channel may do.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'http'
import { app } from 'electron'
import {
  remoteEventAllowed,
  remoteInvokeAllowed,
  remoteSendAllowed
} from '@shared/remote/allowlist'
import type {
  RemoteDevice,
  RemoteEventFrame,
  RemotePairResponse,
  RemoteRpcRequest,
  RemoteRpcResponse,
  RemoteScope,
  RemoteSessionInfo
} from '@shared/remote/types'
import type { IpcEventChannel, IpcInvokeChannel, IpcSendChannel } from '@shared/ipc/contract'
import { STREAM_TERMINAL_PREFIX, type StreamEvent } from '@shared/streamEvents'
import { onBroadcast } from '../services/windowBroadcast'
import { callInvokeHandler, callMessageHandler } from '../ipc/typedIpc'
import { getMainWindow } from '../window/mainWindowRef'
import { getLivePmRoots, getLiveRoots, getPmRoot } from '../services/projectState'
import { RemoteDeviceStore, toSummary } from './devices'
import { appendRemoteAudit } from './audit'
import { applyRemoteEventPolicy, applyRemoteResultPolicy } from './policy'
import { RemoteGuardError, guardRemoteArgs, type RemoteGuardContext } from './argGuards'

/** Largest request body accepted, for `/rpc` and `/pair` alike. */
const MAX_BODY_BYTES = 1024 * 1024
/** Frames kept per device so a reconnect can replay with `Last-Event-ID`. */
const REPLAY_BUFFER = 256
/**
 * Permission requests remembered per conversation. A turn has a handful open at
 * most; the cap only stops an abandoned conversation growing without bound.
 */
const MAX_PENDING_PERMISSIONS = 64

function rlog(event: string, data?: Record<string, unknown>): void {
  console.info(`[remote] ${event}`, data ?? {})
}

interface Subscriber {
  deviceId: string
  res: ServerResponse
}

/**
 * What a device may replay after a drop. Kept per device, not per connection:
 * a phone that dozes reconnects on a new socket, and a buffer that died with
 * the old one would make `Last-Event-ID` useless (D3, §7).
 */
interface DeviceStream {
  /** Frames sent to this device, newest last. */
  buffer: RemoteEventFrame[]
}

export class RemoteGateway {
  private server: Server | null = null
  private port: number | null = null
  private untap: (() => void) | null = null
  private subscribers = new Set<Subscriber>()
  private streams = new Map<string, DeviceStream>()
  /**
   * Gateway-wide and monotonic, so an id a device reports in `Last-Event-ID`
   * still means the same frame on its next connection.
   */
  private seq = 0
  /**
   * `conversationId → requestId → toolInput`, recorded as permission requests
   * go out. A device's "allow" is answered with the input recorded here rather
   * than the one it sent back, so approving a tool call can't change it
   * (review B3). Also the check that the request was ever sent at all.
   */
  private pendingPermissions = new Map<string, Map<string, Record<string, unknown>>>()
  private lastError: string | null = null

  constructor(private readonly devices = new RemoteDeviceStore()) {}

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  isRunning(): boolean {
    return this.server !== null
  }

  status(): { running: boolean; port: number | null; error: string | null } {
    return { running: this.isRunning(), port: this.port, error: this.lastError }
  }

  deviceStore(): RemoteDeviceStore {
    return this.devices
  }

  connectedDeviceIds(): string[] {
    return [...new Set([...this.subscribers].map((s) => s.deviceId))]
  }

  async start(port: number): Promise<void> {
    if (this.server) return
    this.lastError = null
    await new Promise<void>((resolve, reject) => {
      const server = createServer((req, res) => {
        void this.route(req, res).catch((err: unknown) => {
          // A handler that throws must not take the server down.
          console.error('[remote] request failed', err)
          if (!res.headersSent) this.json(res, 500, { error: 'Internal error' })
        })
      })
      // SSE connections are held open indefinitely.
      server.requestTimeout = 0
      server.headersTimeout = 0
      server.on('error', (err) => {
        this.lastError = String(err)
        console.error('[remote] server error', err)
        reject(err)
      })
      server.listen(port, '127.0.0.1', () => {
        this.server = server
        this.port = port
        rlog('started', { port })
        resolve()
      })
    })
    this.untap = onBroadcast((channel, args) => this.fanOut(channel, args))
  }

  async stop(reason: string): Promise<void> {
    this.untap?.()
    this.untap = null
    for (const sub of this.subscribers) sub.res.end()
    this.subscribers.clear()
    this.streams.clear()
    this.pendingPermissions.clear()
    const server = this.server
    this.server = null
    this.port = null
    if (!server) return
    await new Promise<void>((resolve) => server.close(() => resolve()))
    rlog('stopped', { reason })
  }

  /** Close every stream a device holds — called on revoke, so it takes effect at once. */
  disconnectDevice(deviceId: string): void {
    for (const sub of [...this.subscribers]) {
      if (sub.deviceId !== deviceId) continue
      sub.res.end()
      this.subscribers.delete(sub)
    }
  }

  // ── The broadcast tap (D8) ────────────────────────────────────────────────

  /**
   * Forward one `broadcast()` to every subscribed device, if the allowlist
   * carries the channel. Nothing is re-emitted and no new emitter is added:
   * this is the same tap `TurnJournal` uses.
   */
  private fanOut(channel: string, args: unknown[]): void {
    // Permission requests are recorded whether or not anyone is listening: a
    // device can connect mid-turn and answer a card it loaded over HTTP.
    if (channel === 'parser:event') this.recordPermissionRequests(args)
    if (this.subscribers.size === 0) return
    if (!remoteEventAllowed(channel)) return

    // `settings:changed` carries a settings snapshot, which needs the same
    // overlay as `settings:getAll` or a desktop settings edit would hand the
    // phone Auto back (review B1).
    const safeArgs = applyRemoteEventPolicy(channel, args)
    const frame: RemoteEventFrame = {
      seq: ++this.seq,
      channel: channel as IpcEventChannel,
      args: safeArgs
    }
    for (const sub of this.subscribers) {
      const stream = this.streamFor(sub.deviceId)
      stream.buffer.push(frame)
      if (stream.buffer.length > REPLAY_BUFFER) stream.buffer.shift()
      this.writeFrame(sub, frame)
    }
  }

  private streamFor(deviceId: string): DeviceStream {
    let stream = this.streams.get(deviceId)
    if (!stream) {
      stream = { buffer: [] }
      this.streams.set(deviceId, stream)
    }
    return stream
  }

  /**
   * Remember the `toolInput` of every permission request going out, keyed by
   * the conversation it belongs to.
   *
   * `StreamEvent` has no conversation id; `agentId` is the stream terminal,
   * which is `stream:<conversationId>` — the same derivation the renderer makes
   * (`stores/chat/streamIngest.ts:313-317`).
   */
  private recordPermissionRequests(args: unknown[]): void {
    const payload = args[0]
    const events: StreamEvent[] = Array.isArray(payload)
      ? (payload as StreamEvent[])
      : payload
        ? [payload as StreamEvent]
        : []
    for (const event of events) {
      if (event?.type === 'turn:end') {
        // The turn is over; nothing it asked can still be answered. A turn that
        // errors out instead leaves its entries behind, which the per-
        // conversation cap bounds and which main refuses anyway — a decision
        // for a request the CLI is no longer holding is not delivered.
        this.pendingPermissions.delete(conversationIdOf(event))
        continue
      }
      if (event?.type !== 'agent:permission-request' || !event.permission) continue
      const convId = conversationIdOf(event)
      if (!convId) continue
      let byRequest = this.pendingPermissions.get(convId)
      if (!byRequest) {
        byRequest = new Map()
        this.pendingPermissions.set(convId, byRequest)
      }
      if (byRequest.size >= MAX_PENDING_PERMISSIONS) {
        // Drop the oldest rather than grow without bound. Losing one means a
        // device is told its decision is stale, which is the safe direction.
        const oldest = byRequest.keys().next().value
        if (oldest !== undefined) byRequest.delete(oldest)
      }
      byRequest.set(event.permission.requestId, event.permission.toolInput ?? {})
    }
  }

  /** The guard context: what a device's arguments are checked against. */
  private guardContext(): RemoteGuardContext {
    return {
      // D13: a remote session runs in the project open on the desktop, and
      // nowhere else. Live roots cover a multi-folder workspace; a worktree
      // outside them is refused, which is the conservative direction.
      allowedRoots: [...new Set([...getLiveRoots(), ...getLivePmRoots()])],
      pendingToolInput: (conversationId, requestId) =>
        this.pendingPermissions.get(conversationId)?.get(requestId)
    }
  }

  private writeFrame(sub: Subscriber, frame: RemoteEventFrame): void {
    try {
      sub.res.write(`id: ${frame.seq}\ndata: ${JSON.stringify(frame)}\n\n`)
    } catch {
      // The phone went away mid-write (doze, tunnel drop). The 'close' handler
      // registered in handleEvents removes the subscriber; nothing to do here.
    }
  }

  // ── Routing ───────────────────────────────────────────────────────────────

  private async route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${this.port}`)
    const path = url.pathname

    if (req.method === 'POST' && path === '/pair') return this.handlePair(req, res)

    // Everything past here needs a paired device.
    const auth = this.authorise(req)
    if ('error' in auth) {
      this.json(res, auth.status, { error: auth.error })
      return
    }
    const { device } = auth
    this.devices.touch(device.id)

    if (req.method === 'GET' && path === '/session') return this.handleSession(res, device)
    if (req.method === 'GET' && path === '/events') return this.handleEvents(req, res, device)
    if (req.method === 'POST' && path === '/rpc') return this.handleRpc(req, res, device)

    this.json(res, 404, { error: 'Not found' })
  }

  /**
   * The bearer token, and the tailnet identity if one was pinned (D11).
   *
   * There is no `Origin` check: a bearer token in a header is not sent
   * ambiently by the platform the way a cookie is, so there is no cross-site
   * request to forge.
   */
  private authorise(
    req: IncomingMessage
  ): { device: RemoteDevice } | { error: string; status: number } {
    const header = req.headers.authorization
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : ''
    if (!token) return { error: 'Not paired', status: 401 }
    const device = this.devices.byToken(token)
    if (!device) return { error: 'Not paired', status: 401 }

    if (this.pinTailnetUser && device.tailnetLogin) {
      const login = tailnetLogin(req)
      // Only enforced when a proxy supplied the header at all: with no tailnet
      // in front, there is nothing to compare and the token stands alone.
      if (login && login !== device.tailnetLogin) {
        appendRemoteAudit({ deviceId: device.id, action: 'auth:tailnet-mismatch', target: login })
        return { error: 'Tailnet identity does not match this device', status: 403 }
      }
    }
    return { device }
  }

  /** Set from settings by the lifecycle module, so the gateway reads no settings itself. */
  pinTailnetUser = true

  // ── Endpoints ─────────────────────────────────────────────────────────────

  private async handlePair(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await this.readJson(req, res)
    if (body === undefined) return
    const { code, deviceName } = (body ?? {}) as { code?: unknown; deviceName?: unknown }
    if (typeof code !== 'string' || typeof deviceName !== 'string') {
      this.json(res, 400, { error: 'code and deviceName are required' })
      return
    }
    const result = this.devices.redeem(code, deviceName, tailnetLogin(req))
    if ('error' in result) {
      rlog('pair-refused', { reason: result.error })
      this.json(res, 403, { error: result.error })
      return
    }
    appendRemoteAudit({
      deviceId: result.device.id,
      action: 'pair',
      target: result.device.name
    })
    rlog('paired', { deviceId: result.device.id, scope: result.device.scope })
    const payload: RemotePairResponse = {
      token: result.token,
      device: toSummary(result.device)
    }
    this.json(res, 200, payload)
  }

  private handleSession(res: ServerResponse, device: RemoteDevice): void {
    const pmRoot = getPmRoot()
    const info: RemoteSessionInfo = {
      device: toSummary(device),
      desktopName: app.getName(),
      appVersion: app.getVersion(),
      projectName: pmRoot ? (pmRoot.split(/[\\/]/).filter(Boolean).pop() ?? null) : null,
      windowOpen: getMainWindow() !== null
    }
    this.json(res, 200, info)
  }

  private handleEvents(req: IncomingMessage, res: ServerResponse, device: RemoteDevice): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      // Proxies that buffer would defeat the point of a stream.
      'X-Accel-Buffering': 'no'
    })
    res.write(': connected\n\n')

    const sub: Subscriber = { deviceId: device.id, res }
    this.subscribers.add(sub)

    // A phone that dozed reconnects on a new socket and asks to resume. The
    // buffer is per device and the ids are gateway-wide, so the frames it
    // missed are still there — as many as REPLAY_BUFFER holds.
    const stream = this.streamFor(device.id)
    const lastId = Number(req.headers['last-event-id'] ?? 0)
    if (lastId > 0) {
      const missed = stream.buffer.filter((f) => f.seq > lastId)
      rlog('resume', { deviceId: device.id, lastId, replayed: missed.length })
      for (const frame of missed) this.writeFrame(sub, frame)
    }

    const keepAlive = setInterval(() => {
      try {
        res.write(': keep-alive\n\n')
      } catch {
        // Written to a closed socket; 'close' below cleans up.
      }
    }, 25_000)

    req.on('close', () => {
      clearInterval(keepAlive)
      this.subscribers.delete(sub)
    })
  }

  private async handleRpc(
    req: IncomingMessage,
    res: ServerResponse,
    device: RemoteDevice
  ): Promise<void> {
    const body = await this.readJson(req, res)
    if (body === undefined) return
    const { kind, channel, args } = (body ?? {}) as Partial<RemoteRpcRequest>

    if ((kind !== 'invoke' && kind !== 'send') || typeof channel !== 'string') {
      this.json(res, 400, { error: 'kind and channel are required' })
      return
    }
    const callArgs = Array.isArray(args) ? args : []

    const allowed =
      kind === 'invoke'
        ? remoteInvokeAllowed(device.scope, channel)
        : remoteSendAllowed(device.scope, channel)

    if (!allowed) {
      // Warn, not error: a denial is the allowlist working. It is logged because
      // it is also how a missing read is found while the client is young — a
      // screen that renders empty shows up here as the channel it wanted.
      console.warn('[remote] channel refused', { channel, kind, scope: device.scope })
      appendRemoteAudit({ deviceId: device.id, action: `refused:${kind}`, target: channel })
      this.reply(res, 403, {
        ok: false,
        error: `${channel} is not available remotely`,
        code: 'forbidden'
      })
      return
    }

    appendRemoteAudit({ deviceId: device.id, action: kind, target: channel })

    // What a device may pass, not just which channel it may call (review B2/B3).
    // A read channel passes through untouched; every control channel has a
    // guard that rebuilds its arguments field by field.
    let safeArgs: unknown[]
    try {
      safeArgs = guardRemoteArgs(channel, callArgs, this.guardContext())
    } catch (err) {
      if (!(err instanceof RemoteGuardError)) throw err
      console.warn('[remote] arguments refused', { channel, error: err.message })
      appendRemoteAudit({ deviceId: device.id, action: 'refused:args', target: channel })
      this.reply(res, 403, { ok: false, error: err.message, code: 'forbidden' })
      return
    }

    try {
      if (kind === 'send') {
        callMessageHandler(channel as IpcSendChannel, safeArgs)
        this.reply(res, 200, { ok: true, result: null })
        return
      }
      const result = await callInvokeHandler(channel as IpcInvokeChannel, safeArgs)
      // `settings:getAll` is overlaid before it leaves (review B1).
      this.reply(res, 200, { ok: true, result: applyRemoteResultPolicy(channel, result) ?? null })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      // The desktop's own IPC failures are recorded centrally by the ipcMain
      // wrapper; a remote one never reaches it, so it is logged here instead.
      console.error('[remote] rpc handler failed', { channel, error: message })
      this.reply(res, 200, { ok: false, error: message, code: 'failed' })
    }
  }

  // ── Plumbing ──────────────────────────────────────────────────────────────

  /**
   * Read and parse a JSON body. Answers the request and returns `undefined`
   * when the body is too large or not JSON, so callers just bail on that.
   */
  private async readJson(req: IncomingMessage, res: ServerResponse): Promise<unknown> {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of req) {
      size += (chunk as Buffer).length
      if (size > MAX_BODY_BYTES) {
        this.json(res, 413, { error: 'Request too large' })
        req.destroy()
        return undefined
      }
      chunks.push(chunk as Buffer)
    }
    const text = Buffer.concat(chunks).toString('utf-8')
    if (!text) return null
    try {
      return JSON.parse(text)
    } catch {
      this.json(res, 400, { error: 'Body must be JSON' })
      return undefined
    }
  }

  private json(res: ServerResponse, status: number, payload: unknown): void {
    const text = JSON.stringify(payload)
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(text)
    })
    res.end(text)
  }

  private reply(res: ServerResponse, status: number, payload: RemoteRpcResponse): void {
    this.json(res, status, payload)
  }
}

/**
 * The conversation a stream event belongs to. `agentId` is the stream terminal
 * (`stream:<conversationId>`); anything else — a real terminal, a replay — has
 * no conversation and yields ''.
 */
function conversationIdOf(event: StreamEvent): string {
  const id = event?.agentId
  if (typeof id !== 'string' || !id.startsWith(STREAM_TERMINAL_PREFIX)) return ''
  return id.slice(STREAM_TERMINAL_PREFIX.length)
}

/**
 * The login a tailnet proxy attached to this request, if any. `tailscale serve`
 * strips these headers from what the client sent before adding its own, so the
 * value cannot be spoofed by the device (verified against the Serve docs,
 * 2026-12-16 — see §3.1).
 */
function tailnetLogin(req: IncomingMessage): string | null {
  const value = req.headers['tailscale-user-login']
  if (Array.isArray(value)) return value[0] ?? null
  return typeof value === 'string' && value ? value : null
}

export type { RemoteScope }
