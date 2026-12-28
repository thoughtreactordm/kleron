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
import { randomUUID } from 'crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'http'
import {
  remoteEventAllowed,
  remoteInvokeAllowed,
  remoteNeedsSpace,
  remoteSendAllowed
} from '@shared/remote/allowlist'
import type {
  RemoteDevice,
  RemoteEventFrame,
  RemotePairResponse,
  RemoteRpcRequest,
  RemoteRpcResponse,
  RemoteScope,
  RemoteSessionInfo,
  RemoteSpaceInfo
} from '@shared/remote/types'
import type { IpcEventChannel, IpcInvokeChannel, IpcSendChannel } from '@shared/ipc/contract'
import { STREAM_TERMINAL_PREFIX, type StreamEvent } from '@shared/streamEvents'
import { SETTINGS_METADATA } from '@shared/settings/metadata'
import type { ChatEffortCeiling } from '@shared/settings'
import { isAgentBrand } from '@shared/adapters/types'
import { isForSpace } from '@shared/spaces'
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

/**
 * Origins the client is served from, which browsers require us to name before
 * they will let it call us (review, round 4).
 *
 * Both real ways to run the client are cross-origin: `npm run dev:remote`
 * serves from Vite, and the Capacitor app from its own scheme. `tailscale
 * serve` is a reverse proxy and adds no CORS headers of its own, so saying yes
 * is the gateway's job.
 *
 * It is an exact list rather than `*`, and it is matched, never reflected. The
 * honest account of what that buys: a bearer token is not sent ambiently the
 * way a cookie is, so CORS is not what keeps an attacker out — a non-browser
 * client ignores it entirely. What it does do is stop a page the user happens
 * to have open from reading this gateway's answers, and keep the list of what
 * may talk to the desktop written down in one place.
 */
const ALLOWED_ORIGINS: readonly string[] = [
  // Capacitor, Android (`androidScheme: 'https'`) and iOS respectively.
  'https://localhost',
  'capacitor://localhost',
  'ionic://localhost'
]
/**
 * The dev server, which picks its own port (`npm run dev:remote`).
 *
 * Only honoured in a development build. A packaged desktop has no reason to
 * name one, and naming it would give any page served on `http://localhost:*`
 * on that machine read access to this gateway's answers — `POST /pair`
 * included, which takes no token (review).
 */
const DEV_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/

/**
 * How `remote.pinTailnetUser` is labelled in Settings › Remote, read from the
 * metadata the tab itself renders.
 *
 * The direct-request refusal tells the user which switch to turn off, so it has
 * to name the one they will actually see; a literal in this file drifted from
 * the label the first time it was written (review, round 6). Falling back to
 * the key rather than a guess keeps a rename honest, and the gateway test
 * compares the message against this same metadata.
 */
const PIN_SETTING_LABEL =
  SETTINGS_METADATA.find((meta) => meta.key === 'remote.pinTailnetUser')?.label ??
  'remote.pinTailnetUser'

/**
 * The CORS headers for a request, or none when its origin isn't ours.
 *
 * A same-origin or non-browser request has no `Origin` and needs no headers;
 * an origin we don't know gets none either, which the browser turns into the
 * block. Credentials are never allowed: the client sends a bearer token it
 * holds itself, and must not be able to rely on ambient ones.
 */
function applyCors(req: IncomingMessage, res: ServerResponse, allowDevOrigin: boolean): void {
  const origin = req.headers.origin
  if (typeof origin !== 'string') return
  if (!ALLOWED_ORIGINS.includes(origin) && !(allowDevOrigin && DEV_ORIGIN.test(origin))) return
  res.setHeader('Access-Control-Allow-Origin', origin)
  // More than one origin can be allowed, so caches must key on which one asked.
  res.setHeader('Vary', 'Origin')
  res.setHeader(
    'Access-Control-Allow-Headers',
    `Authorization, Content-Type, Last-Event-ID, ${SPACE_HEADER_NAME}`
  )
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Max-Age', '600')
}

function rlog(event: string, data?: Record<string, unknown>): void {
  console.info(`[remote] ${event}`, data ?? {})
}

/**
 * The space a request is addressed to (§3.8). A header rather than an argument
 * so the preload domain modules the client reuses stay untouched (§3.3) — they
 * know nothing about spaces, and should not have to.
 */
const SPACE_HEADER = 'x-kleron-space'
/**
 * The same header as the client writes it. It has to be advertised in the
 * preflight: the shell is a different origin to the gateway (D9), so a header
 * missing from `Access-Control-Allow-Headers` is a blocked request, not a 403.
 */
const SPACE_HEADER_NAME = 'X-Kleron-Space'

interface Subscriber {
  deviceId: string
  res: ServerResponse
  /** The space this stream is for (§3.8); tagged frames for others are dropped. */
  space: string
}

/**
 * Everything the gateway needs from the desktop, supplied by `index.ts`.
 *
 * The gateway imports no Electron and no main service, which is not only the
 * vitest constraint in §10 — it is what lets the security surface (401s, scope
 * refusals, guard refusals, replay) be tested against a real server on a real
 * port. It also makes the dispatch rule structural rather than a convention:
 * there is no `settingsService` in scope here to call instead of the handler.
 */
export interface RemoteHost {
  /** Dispatch an `invoke`, through the registered IPC handler. */
  invoke(channel: IpcInvokeChannel, args: unknown[]): Promise<unknown>
  /** Dispatch a `send`, through the registered IPC handler. */
  send(channel: IpcSendChannel, args: unknown[]): void
  /** Tap `broadcast()`. Returns the untap. */
  subscribe(listener: (channel: string, args: unknown[]) => void): () => void
  /**
   * Absolute directories a remote-started session may run in, in `spaceId`
   * (D13, narrowed by §3.8).
   *
   * One space's roots, not every live root: a phone addressing space A has no
   * business starting a session in space B's folders, and before R1-5 it could.
   */
  roots(spaceId: string): string[]
  /**
   * `chat.effortCeiling` as the desk has it, so the start guard can hold a
   * device's `effort` to it. Read through the host, like every other desk
   * value: there is no `settingsService` in the gateway's scope.
   */
  effortCeiling(): ChatEffortCeiling
  /** Is this space live in main? A request naming any other is refused. */
  isSpaceLive(spaceId: string): boolean
  /**
   * Every space the registry knows, by local path — what bounds `space:open`
   * (R1-7). Not only the live ones: the point of the channel is to open a space
   * that is not live yet.
   */
  knownSpacePaths(): string[]
  /**
   * Run `fn` with main resolving the workspace, PM root, active repo and roots
   * against `spaceId` rather than the desktop's visible space (§3.8).
   */
  runInSpace<T>(spaceId: string, fn: () => T): T
  /**
   * The isolation worktree a conversation is bound to, or null.
   *
   * A device cannot work this out for itself: `worktree:` is denied, so its
   * `worktreesStore` is always empty, and the in-memory session binding lives
   * in the *desktop's* renderer. Left to itself a phone falls through to
   * `worktreeCreate`, is refused, and then — because the failure reads as "git
   * couldn't" rather than "you may not" — runs on the live branch (review).
   */
  worktreeFor(conversationId: string): string | null
  /**
   * Provision an isolated worktree inside `spaceId` for a conversation that
   * does not have one yet (e.g. a brand-new chat started from a phone, or an
   * existing chat that never cut a worktree). Main picks the root from
   * `spaceId`'s live roots and persists the binding — the phone never chooses
   * the path and never runs on the live branch.
   */
  ensureWorktreeFor?(
    spaceId: string,
    conversationId: string,
    agentLabel: string
  ): Promise<string | null>
  /** What `GET /session` reports. */
  describe(): {
    desktopName: string
    appVersion: string
    projectName: string | null
    windowOpen: boolean
    spaces: RemoteSpaceInfo[]
  }
}

/**
 * What a start's own conversation row yields. `exists: false` covers a row the
 * space does not have and one this lookup could not read, so neither provisions
 * a worktree for a chat that may not be there.
 */
interface StartLookup {
  exists: boolean
  ids: string[]
}

const NO_START_CONVERSATION: StartLookup = { exists: false, ids: [] }

export class RemoteGateway {
  private server: Server | null = null
  private port: number | null = null
  private untap: (() => void) | null = null
  private subscribers = new Set<Subscriber>()
  /**
   * Every forwarded frame, newest last, independent of who is connected.
   *
   * One ring for the whole gateway, not one per device or per connection
   * (review S2). A phone that dozes has no subscriber at all during the gap,
   * so a buffer filled on the way out to a subscriber would hold nothing for
   * exactly the case `Last-Event-ID` exists to cover; and a device with two
   * sockets open would have had each frame pushed twice. Every device in scope
   * sees the same frames (§10, S3), so there is nothing per-device to keep.
   */
  private replay: RemoteEventFrame[] = []
  /**
   * Gateway-wide and monotonic, so an id a device reports in `Last-Event-ID`
   * still means the same frame on its next connection.
   */
  private seq = 0
  /**
   * This desktop run, in the id of every frame (`<epoch>:<seq>`). A reconnect
   * carrying another epoch's id gets the whole ring rather than nothing.
   */
  private readonly epoch = randomUUID().slice(0, 8)
  /**
   * `conversationId → requestId → the request as it went out`, recorded as
   * permission requests are forwarded. A device's "allow" is answered with the
   * input recorded here rather than the one it sent back, so approving a tool
   * call can't change what the tool was asked to do (review B3). The tool name
   * comes with it because `AskUserQuestion` answers *through* its input and so
   * needs the one narrow exception (see `argGuards.ts`).
   *
   * An entry is removed once a decision for it is accepted, so a `requestId`
   * cannot be answered twice. It is **not** keyed by device, and does not
   * pretend to be: every device in scope is sent every request (§10, S3), so
   * any of them may answer one.
   */
  private pendingPermissions = new Map<
    string,
    Map<string, { toolName: string; toolInput: Record<string, unknown> }>
  >()
  private lastError: string | null = null

  constructor(
    private readonly host: RemoteHost,
    private readonly devices = new RemoteDeviceStore(),
    /**
     * Whether the dev server counts as an allowed origin. Passed in rather than
     * read here, because this module imports no Electron — `index.ts` knows
     * whether the app is packaged.
     */
    private readonly allowDevOrigin = false
  ) {}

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

  /** Open `/events` streams, however many devices they belong to. For tests. */
  subscriberCount(): number {
    return this.subscribers.size
  }

  connectedDeviceIds(): string[] {
    return [...new Set([...this.subscribers].map((s) => s.deviceId))]
  }

  async start(port: number): Promise<void> {
    if (this.server) return
    this.lastError = null
    await new Promise<void>((resolve, reject) => {
      const server = createServer((req, res) => {
        // Before anything can answer, so a refusal carries them too: a browser
        // reads the status of a cross-origin response only if it is allowed to
        // read the response at all.
        applyCors(req, res, this.allowDevOrigin)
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
        // The bound port, not the requested one: port 0 means "any free port",
        // which the tests use so parallel files never collide.
        const address = server.address()
        this.port = typeof address === 'object' && address ? address.port : port
        rlog('started', { port: this.port })
        resolve()
      })
    })
    this.untap = this.host.subscribe((channel, args) => this.fanOut(channel, args))
  }

  async stop(reason: string): Promise<void> {
    this.untap?.()
    this.untap = null
    for (const sub of this.subscribers) sub.res.end()
    this.subscribers.clear()
    this.replay = []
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
    if (!remoteEventAllowed(channel)) return

    // `settings:changed` carries a settings snapshot, which needs the same
    // overlay as `settings:getAll` or a desktop settings edit would hand the
    // phone Auto back (review B1).
    const safeArgs = applyRemoteEventPolicy(channel, args)
    const frame: RemoteEventFrame = {
      seq: ++this.seq,
      epoch: this.epoch,
      channel: channel as IpcEventChannel,
      args: safeArgs
    }
    // Buffered whether or not anyone is listening — that is the whole point.
    this.replay.push(frame)
    if (this.replay.length > REPLAY_BUFFER) this.replay.shift()
    for (const sub of this.subscribers) this.writeFrame(sub, frame)
  }

  /**
   * Where a reconnecting device left off.
   *
   * An id from another run of the desktop — or one in any shape this version
   * doesn't write — resumes from 0, which hands back the whole ring. That is
   * the safe direction: the alternative is a phone holding a high id from
   * before a restart and hearing nothing until the new counter passes it.
   */
  private parseLastEventId(raw: string): { seq: number; sameRun: boolean } {
    const [epoch, seqText] = raw.split(':')
    const seq = Number(seqText)
    if (epoch !== this.epoch || !Number.isFinite(seq)) return { seq: 0, sameRun: false }
    return { seq, sameRun: true }
  }

  /**
   * Forget the request a dispatched decision answered, so a second call with
   * the same id finds nothing pending and — for an `allow` — is refused.
   *
   * The args have been through the guard, so their shape is already known; a
   * decision the desktop answered is never retired here and stays answerable
   * from a phone until the turn ends, which main tolerates because it drops
   * ids it is no longer holding.
   */
  private retireDecision(args: unknown[]): void {
    const [conversationId, decision] = args
    const requestId = (decision as { requestId?: unknown } | undefined)?.requestId
    if (typeof conversationId !== 'string' || typeof requestId !== 'string') return
    const byRequest = this.pendingPermissions.get(conversationId)
    if (!byRequest) return
    byRequest.delete(requestId)
    if (byRequest.size === 0) this.pendingPermissions.delete(conversationId)
  }

  /** Frames after `lastId` that are still in the ring. */
  private missedSince(lastId: number): RemoteEventFrame[] {
    return this.replay.filter((f) => f.seq > lastId)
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
      byRequest.set(event.permission.requestId, {
        toolName: event.permission.toolName,
        toolInput: event.permission.toolInput ?? {}
      })
    }
  }

  /** The guard context: what a device's arguments are checked against. */
  /**
   * The agent session ids a conversation already owns **under the brand this
   * start is for**, for the one guard that needs them.
   *
   * It goes through the same read handler a device could call itself
   * (`chat:getConversation`, on the read allowlist), so this adds no reach: it
   * moves a check the device cannot be trusted to make onto the desktop. A
   * conversation that can't be read yields none, and the guard then refuses
   * any `resumeSessionId` — the safe direction, since a start with no resume
   * injects the history instead of losing it.
   *
   * `sessionIds` is keyed by brand, with `claude` doubling as the legacy single
   * slot, and it also holds `<brand>AgentId` markers. Flattening it with
   * `Object.values` accepted another brand's session — and an agent id — as a
   * resume for this one (review, round 6), so only the brand's own slot counts.
   * `resumeSessionFor` picks from exactly that slot, or from a session whose
   * agent id matches, which is the same brand again.
   */
  private async sessionIdsForStart(args: unknown[]): Promise<StartLookup> {
    const opts = args[0] as { conversationId?: unknown; brand?: unknown } | undefined
    const conversationId = opts?.conversationId
    if (typeof conversationId !== 'string') return NO_START_CONVERSATION
    // The renderer defaults a missing brand to Claude (`useChatSend.ts`), and
    // `claude` is also where a pre-brand row kept its only session. Anything
    // that is not a registered brand yields no ids at all: the guard refuses
    // such a start outright, and until it does this lookup must not be aimed at
    // a key of the device's choosing — `sessionIds` holds `<brand>AgentId`
    // markers too (review, round 7).
    const asked = opts?.brand
    if (asked !== undefined && !isAgentBrand(asked)) return NO_START_CONVERSATION
    const brand = typeof asked === 'string' && asked ? asked : 'claude'
    try {
      const row = (await this.host.invoke('chat:getConversation', [conversationId])) as
        { sessionIds?: Record<string, string> | null } | null | undefined
      if (!row) return NO_START_CONVERSATION
      const own = row.sessionIds?.[brand]
      return { exists: true, ids: typeof own === 'string' && own ? [own] : [] }
    } catch (err) {
      console.warn('[remote] could not read a conversation before a start', {
        conversationId,
        error: err instanceof Error ? err.message : String(err)
      })
      return NO_START_CONVERSATION
    }
  }

  /** The conversation's bound worktree, for the one guard that needs it. */
  private worktreeForStart(args: unknown[]): string | null {
    const conversationId = (args[0] as { conversationId?: unknown } | undefined)?.conversationId
    if (typeof conversationId !== 'string') return null
    return this.host.worktreeFor(conversationId)
  }

  /**
   * Resolve the conversation's existing worktree, or ask the desktop host to
   * cut an isolated one inside `space` when none exists yet.
   */
  private async ensureWorktreeForStart(space: string, args: unknown[]): Promise<string | null> {
    const existing = this.worktreeForStart(args)
    if (existing) return existing
    if (!this.host.ensureWorktreeFor) return null
    const opts = args[0] as { conversationId?: unknown; agentLabel?: unknown } | undefined
    const conversationId = opts?.conversationId
    if (typeof conversationId !== 'string' || !conversationId) return null
    const agentLabel =
      typeof opts?.agentLabel === 'string' && opts.agentLabel ? opts.agentLabel : 'Remote'
    return this.host.ensureWorktreeFor(space, conversationId, agentLabel)
  }

  /**
   * The space a request names, or a refusal fit to send back.
   *
   * Never falls back to the visible space: serving a request quietly from
   * whatever the desktop happens to be showing is how a phone ends up writing
   * to the wrong project, and the two refusals are told apart so a stale picker
   * (space closed) reads differently from a client that never sent the header.
   */
  private requestSpace(req: IncomingMessage): { space: string } | { error: string } {
    const header = req.headers[SPACE_HEADER]
    const raw = Array.isArray(header) ? header[0] : header
    const space = typeof raw === 'string' ? raw.trim() : ''
    if (!space) return { error: 'This request named no space' }
    if (!this.host.isSpaceLive(space)) {
      return { error: `That space is not open on the desktop (${space})` }
    }
    return { space }
  }

  private guardContext(
    space: string,
    knownSessionIds: readonly string[] = [],
    conversationWorktree: string | null = null
  ): RemoteGuardContext {
    return {
      // D13: a remote session runs in the project open on the desktop, and
      // nowhere else. Live roots cover a multi-folder workspace; a worktree
      // outside them is refused, which is the conservative direction. §3.8
      // narrows this further to the roots of the space the request names.
      allowedRoots: this.host.roots(space),
      effortCeiling: this.host.effortCeiling(),
      // R1-7: `space:open` takes a path, so the guard needs the set of spaces
      // the person has already opened on this machine to bound it.
      knownSpacePaths: this.host.knownSpacePaths(),
      knownSessionIds,
      conversationWorktree,
      pendingRequest: (conversationId, requestId) =>
        this.pendingPermissions.get(conversationId)?.get(requestId)
      // No `retire` here on purpose: a guard rebuilds arguments and nothing
      // more. Retiring a request is `retireDecision`, after the dispatch.
    }
  }

  /** Writes `frame` to `sub`, or returns false when it is not for its space. */
  private writeFrame(sub: Subscriber, frame: RemoteEventFrame): boolean {
    // Filtered here rather than in `fanOut` so a resume is filtered too: the
    // replay ring is one ring for the whole gateway, and a phone that dozed
    // must not wake to another space's frames. An untagged frame is for
    // everyone, which is what `isForSpace` says of a missing tag.
    if (!isForSpace(frame.args[0] as { spaceIds?: string[] } | undefined, sub.space)) return false
    try {
      sub.res.write(`id: ${frame.epoch}:${frame.seq}\ndata: ${JSON.stringify(frame)}\n\n`)
    } catch {
      // The phone went away mid-write (doze, tunnel drop). The 'close' handler
      // registered in handleEvents removes the subscriber; nothing to do here.
    }
    return true
  }

  // ── Routing ───────────────────────────────────────────────────────────────

  private async route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${this.port}`)
    const path = url.pathname

    // Before auth, and before the route table: a preflight carries no
    // `Authorization` header by definition, so answering it after `authorise`
    // would 401 every cross-origin call the browser is asking about.
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Content-Length': 0 })
      res.end()
      return
    }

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
      // A *missing* header is not a pass (review S8). Serve strips whatever a
      // client sends and sets the header itself, so a request that arrived
      // through Serve always carries one; a request without one did not come
      // through Serve, which for a device paired over the tailnet means
      // something else is holding its token.
      const login = tailnetLogin(req)
      if (!login) {
        appendRemoteAudit({ deviceId: device.id, action: 'auth:tailnet-missing' })
        return { error: 'Tailnet identity is required for this device', status: 403 }
      }
      if (login !== device.tailnetLogin) {
        appendRemoteAudit({ deviceId: device.id, action: 'auth:tailnet-mismatch', target: login })
        return { error: 'Tailnet identity does not match this device', status: 403 }
      }
      // And the header has to have come from Serve rather than from a local
      // caller that set it by hand. Serve proxies under the tailnet hostname,
      // so a loopback `Host` means the request reached the port directly and
      // its identity header is its own invention.
      //
      // **Unverified assumption** (review, round 6): this holds only if Serve
      // proxies with the original `Host` rather than rewriting it to the
      // target. It was checked against the docs, not a live tailnet, and
      // `pinTailnetUser` defaults on — so if Serve does rewrite it, every
      // pinned device lands here. That is why this refusal says something
      // different from the missing-header one above: a user who hits it can
      // tell the two apart, and turning the setting off is the way out until
      // R0-1 settles it on real hardware.
      if (isLoopbackHost(req)) {
        appendRemoteAudit({ deviceId: device.id, action: 'auth:direct-loopback', target: login })
        return {
          error:
            'This request reached the desktop directly rather than over the tailnet. ' +
            `If you are on the tailnet, turn off "${PIN_SETTING_LABEL}" in Settings › Remote.`,
          status: 403
        }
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
    const info: RemoteSessionInfo = { device: toSummary(device), ...this.host.describe() }
    this.json(res, 200, info)
  }

  private handleEvents(req: IncomingMessage, res: ServerResponse, device: RemoteDevice): void {
    // Same rule as /rpc: a stream that named no space, or a space that is not
    // live, is refused rather than served from the visible one. Switching space
    // on the phone reopens the stream (R1-6).
    const addressed = this.requestSpace(req)
    if ('error' in addressed) {
      this.json(res, 403, { error: addressed.error })
      return
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      // Proxies that buffer would defeat the point of a stream.
      'X-Accel-Buffering': 'no'
    })
    res.write(': connected\n\n')

    const sub: Subscriber = { deviceId: device.id, res, space: addressed.space }
    this.subscribers.add(sub)

    // A phone that dozed reconnects on a new socket and asks to resume. The
    // ring is filled regardless of connection state, so the frames it missed
    // while it had no socket at all are still there — as many as REPLAY_BUFFER
    // holds. Past that it is told, by the gap in the ids, to re-read.
    // Presence decides, not the value: `Last-Event-ID: <epoch>:0` is a device
    // saying it has seen nothing and wants whatever the ring still holds, which
    // is not the same as sending no header at all.
    const header = req.headers['last-event-id']
    const raw = Array.isArray(header) ? header[0] : header
    if (typeof raw === 'string' && raw.length > 0) {
      const resume = this.parseLastEventId(raw)
      const missed = this.missedSince(resume.seq)
      // Counted as written, not as held: the ring is one ring for the whole
      // gateway and `writeFrame` drops another space's frames (§3.8), so the
      // ring's own length would overstate what this device got (review).
      let replayed = 0
      for (const frame of missed) if (this.writeFrame(sub, frame)) replayed++
      rlog('resume', { deviceId: device.id, lastId: raw, sameRun: resume.sameRun, replayed })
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

    // Three channels are *about* spaces rather than inside one, and a desktop
    // sitting on the Hub has no live space to name (§3.8, R1-9). They run
    // outside `runInSpace`, so nothing resolves against a space at all.
    const needsSpace = remoteNeedsSpace(channel)
    let space = ''
    if (needsSpace) {
      const addressed = this.requestSpace(req)
      if ('error' in addressed) {
        console.warn('[remote] request refused for its space', {
          channel,
          reason: addressed.error
        })
        appendRemoteAudit({ deviceId: device.id, action: 'refused:space', target: channel })
        this.reply(res, 403, { ok: false, error: addressed.error, code: 'forbidden' })
        return
      }
      space = addressed.space
    }

    /** Runs `fn` in the request's space, or plainly for a space-free channel. */
    const inSpace = <T>(fn: () => T): T => (needsSpace ? this.host.runInSpace(space, fn) : fn())

    appendRemoteAudit({ deviceId: device.id, action: kind, target: channel })

    // What a device may pass, not just which channel it may call (review B2/B3).
    // A read channel passes through untouched; every control channel has a
    // guard that rebuilds its arguments field by field.
    let safeArgs: unknown[]
    try {
      const start = channel === 'claudeStream:start'
      const conv = start
        ? await inSpace(() => this.sessionIdsForStart(callArgs))
        : NO_START_CONVERSATION
      const worktree = start ? this.worktreeForStart(callArgs) : null
      try {
        safeArgs = guardRemoteArgs(channel, callArgs, this.guardContext(space, conv.ids, worktree))
      } catch (err) {
        // Cutting a worktree is the one thing a refusal can be answered with, and
        // only once every other field has passed and the chat is really in this
        // space: `git worktree add` writes to disk and to the worktree store, so
        // a start that is refused anyway must not leave either behind.
        if (!(err instanceof RemoteGuardError) || !err.needsWorktree || !conv.exists) throw err
        let cut: string | null
        try {
          cut = await this.ensureWorktreeForStart(space, callArgs)
        } catch (cause) {
          const message = cause instanceof Error ? cause.message : String(cause)
          console.error('[remote] could not create worktree for remote start', {
            space,
            error: message
          })
          this.reply(res, 200, {
            ok: false,
            error: `Could not create a worktree for this chat: ${message}`,
            code: 'failed'
          })
          return
        }
        if (!cut) throw err
        safeArgs = guardRemoteArgs(channel, callArgs, this.guardContext(space, conv.ids, cut))
      }
    } catch (err) {
      if (!(err instanceof RemoteGuardError)) throw err
      console.warn('[remote] arguments refused', { channel, error: err.message })
      appendRemoteAudit({ deviceId: device.id, action: 'refused:args', target: channel })
      this.reply(res, 403, { ok: false, error: err.message, code: 'forbidden' })
      return
    }

    try {
      if (kind === 'send') {
        inSpace(() => this.host.send(channel as IpcSendChannel, safeArgs))
        this.reply(res, 200, { ok: true, result: null })
        return
      }
      // Inside the space for the whole await: AsyncLocalStorage follows the
      // async resources a handler creates, so everything the handler reaches
      // resolves against this request's space rather than the visible one.
      const result = await inSpace(() => this.host.invoke(channel as IpcInvokeChannel, safeArgs))
      // Only now: a decision that threw on the way to the CLI has to stay
      // answerable, so the phone can retry it (review).
      if (channel === 'claudeStream:respondToPermission') this.retireDecision(safeArgs)
      // `settings:getAll` is overlaid before it leaves (review B1).
      // Preserve `undefined` vs `null`: `chat:updateConversation` returns
      // `undefined` on success and `null` only when the write was dropped
      // (closed project), which `runConvWrite` turns into a read-only toast.
      const mapped = applyRemoteResultPolicy(channel, result)
      this.reply(res, 200, mapped === undefined ? { ok: true } : { ok: true, result: mapped })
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

/**
 * Whether the request addressed the loopback port directly rather than arriving
 * through `tailscale serve`, which proxies under the tailnet hostname.
 *
 * A caller controls its own `Host`, so this cannot prove a request came through
 * Serve — but a request that admits to loopback did not, and that is the case
 * worth refusing when an identity header is being trusted (review S8). An empty
 * `Host` counts as direct: HTTP/1.1 requires one, so its absence is not Serve.
 */
function isLoopbackHost(req: IncomingMessage): boolean {
  const host = (req.headers.host ?? '').toLowerCase()
  if (!host) return true
  // Strip the port, and the brackets an IPv6 literal carries.
  const name = host.replace(/^\[|\](?::\d+)?$/g, '').replace(/:\d+$/, '')
  return name === 'localhost' || name === '::1' || name.startsWith('127.')
}

export type { RemoteScope }
