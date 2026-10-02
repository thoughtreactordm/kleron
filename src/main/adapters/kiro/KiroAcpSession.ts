/**
 * KiroAcpSession: Kiro CLI chat over ACP, one `kiro-cli acp` process per
 * Kleron conversation (spec `kiro-cli-acp-integration`, "Runtime shape").
 *
 * The official ACP SDK owns framing, request ids and validation. This class
 * owns the process lifecycle around it:
 *
 * - **start** spawns, initializes (V3 gate), then `session/load`s the resume id
 *   or opens a `session/new`, and reports the Kiro session id via
 *   `agent:started` so it lands in the brand-keyed `sessionIds` like any other
 *   brand. Nothing here reads or writes `~/.kiro`.
 * - **turns** are `session/prompt` requests. The prompt *response* settles the
 *   turn, exactly once; Kiro's own `session_info_update` `turn_end` does not.
 * - **replay**: updates `session/load` replays carry `_meta.kiro.replay` and are
 *   dropped before normalization, so history already in chat.db never reaches
 *   `parser:event` / TurnJournal a second time. Live updates become StreamEvents
 *   in `events.ts`.
 * - **stall**: a turn with no inbound traffic for `kiro.turnTimeoutMs` is
 *   cancelled and settled with an actionable warning. Agent-to-client requests
 *   Kleron is still answering (a permission card, a running shell) count as
 *   liveness, never as a stall.
 * - **idle**: the process is reaped after `kiro.idleTimeoutMinutes`; the entry
 *   survives, and the next send re-spawns and loads the same Kiro session.
 * - **crash**: an unexpected exit mid-turn settles that turn with one
 *   `agent:error` and marks the entry dead (the renderer re-starts it with the
 *   resume id). There is no fallback to another brand.
 *
 * Electron-free (vitest has no electron stub): everything electron-bound comes
 * in through {@link KiroSessionDeps}; `session.ts` wires the real ones.
 */
import {
  client,
  PROTOCOL_VERSION,
  RequestError,
  type AnyMessage,
  type ClientConnection,
  type ContentBlock,
  type McpServer,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type SessionNotification,
  type Stream
} from '@agentclientprotocol/sdk'
import type { AgentImageBlock } from '../../../shared/agentImages'
import type { StreamEvent } from '../../../shared/streamEvents'
import {
  initialCascadeStallState,
  planCascadeStallResponse,
  type CascadeStallState
} from '../antigravity/cascadeStallWatchdog'
import {
  createKiroEventState,
  normalizeKiroUpdate,
  settleKiroTurn,
  type KiroEventState
} from './events'
import { KiroClientTools, kiroShell } from './clientTools'
import { KiroApprovals, kiroAllowedRoots } from './executionPolicy'
import type { KiroExit, KiroProcess } from './kiroProcess'
import {
  kiroMeta,
  type KiroAgentCapabilitiesMeta,
  type KiroSessionNewMeta,
  type KiroUpdateMeta
} from './types'

const LOG_TAG = '[KiroAcpSession]'

/** Agent-to-client requests Kleron answers. Anything else gets method-not-found from the SDK. */
const HANDLED_CLIENT_REQUESTS = new Set([
  'session/request_permission',
  'fs/read_text_file',
  'fs/write_text_file',
  'terminal/create',
  'terminal/output',
  'terminal/wait_for_exit',
  'terminal/kill',
  'terminal/release'
])

/** Transcript content. Seen while `session/load` is pending, it is replay even if unmarked. */
const TRANSCRIPT_UPDATES = new Set([
  'user_message_chunk',
  'agent_message_chunk',
  'agent_thought_chunk',
  'tool_call',
  'tool_call_update',
  'plan'
])

/** How long `session/cancel` may take to settle the prompt (observed: ~6 ms). */
const DEFAULT_CANCEL_GRACE_MS = 5000
/** How long to wait for the exit status after the transport drops. */
const EXIT_STATUS_WAIT_MS = 1000

export const KIRO_V3_REQUIRED_MESSAGE = 'Kiro CLI is too old for ACP V3: run `kiro-cli update`.'

export interface KiroSessionDeps {
  /** Spawn `kiro-cli acp` in `cwd`. Tests hand back the fake ACP agent. */
  spawn(cwd: string, onStderrLine: (line: string) => void): KiroProcess
  emit(event: StreamEvent): void
  /** Renderer broadcast for non-parser channels (`terminal:exit`). */
  broadcast(channel: string, payload: unknown): void
  turnTimeoutMs(): number
  idleTimeoutMs(): number
  resolveCwd(cwd: string | undefined): string
  clientVersion(): string
  /** Env for client terminals (`buildAgentSpawnEnv` in the app). */
  spawnEnv(): Record<string, string>
  /** WS28-8 supplies the Kleron MCP endpoint here, for both new and load. */
  mcpServers?(conversationId: string): McpServer[] | Promise<McpServer[]>
  /** Extra workspace roots, sent as `additionalDirectories` when non-empty. */
  additionalDirectories?(conversationId: string): string[]
  /** Every live update, after it is normalized. Replay never reaches it. */
  onUpdate?(conversationId: string, update: SessionNotification['update']): void
  /** WS28-7 answers permissions here. Without it every request is rejected once. */
  onPermission?(
    conversationId: string,
    request: RequestPermissionRequest
  ): Promise<RequestPermissionResponse>
  /** A conversation's child process is gone, for any reason (its terminals are already reaped). */
  onProcessExit?(conversationId: string): void
  /** A conversation's session was stopped for good (WS28-8 revokes its MCP bridge). */
  onSessionEnd?(conversationId: string): void
  log?(event: string, conversationId: string, meta?: Record<string, unknown>): void
  /** Test overrides. */
  watchdogTickMs?: number
  cancelGraceMs?: number
}

export interface KiroStartOpts {
  conversationId: string
  cwd: string
  model?: string
  resumeSessionId?: string
  agentLabel?: string
}

/** A live process plus its ACP connection. Replaced on re-spawn. */
interface KiroLink {
  proc: KiroProcess
  conn: ClientConnection
  /** True between sending `session/load` and its response. */
  loading: boolean
  /** Set by stop / idle reap / stall recycle, so the exit isn't treated as a crash. */
  closing: boolean
  down: boolean
  /** Resolves with the exit status once the link is down. */
  downed: Promise<KiroExit | null>
  inbound: number
  clientRequestsInFlight: number
  replayDropped: number
  kiroNotifications: Map<string, number>
  updateKinds: Map<string, number>
}

interface KiroTurn {
  settled: boolean
  cancelRequested: boolean
  /** Set by the watchdog; becomes the settle warning. */
  stallMessage: string | null
  watchdog: ReturnType<typeof setInterval> | null
  stall: CascadeStallState
  inboundSeen: number
  done: Promise<void>
  resolveDone: () => void
}

interface KiroEntry {
  conversationId: string
  terminalId: string
  cwd: string
  model: string | undefined
  agentLabel: string
  /** The resume anchor: the live Kiro session id, kept across re-spawns. */
  sessionId: string | undefined
  link: KiroLink | null
  /** A link still initializing, so stop() can reap it before it is live. */
  spawning: KiroLink | null
  connecting: Promise<KiroLink> | null
  turn: KiroTurn | null
  /** Tool-call patches and ignored-kind counts for `events.ts`. Outlives re-spawns. */
  events: KiroEventState
  /** What Kiro may touch: the cwd plus the `additionalDirectories` last sent to Kiro. */
  roots: string[]
  /** Shell commands the user approved; `terminal/create` needs one. */
  approvals: KiroApprovals
  /** fs/terminal handlers and the session-owned terminal registry. */
  tools: KiroClientTools
  dead: boolean
  startedEmitted: boolean
  idleTimer: ReturnType<typeof setTimeout> | null
  startedAt: number
}

/** A start/connect failure whose message is already actionable. */
class KiroLinkError extends Error {}

function defaultLog(event: string, conversationId: string, meta?: Record<string, unknown>): void {
  console.log(`${LOG_TAG} ${JSON.stringify({ event, conversationId, ts: Date.now(), ...meta })}`)
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function bump(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1)
}

const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** Describe an exit the user can act on. */
function describeExit(exit: KiroExit | null, stderr: string[]): string {
  if (exit?.spawnError) {
    return `Couldn't launch \`kiro-cli\` (${exit.spawnError}). Check that Kiro CLI is installed and on your PATH, then retry.`
  }
  if (stderr.some((l) => /not logged in/i.test(l))) {
    return 'Kiro CLI is signed out. Run `kiro-cli login`, then retry.'
  }
  const how = exit?.signal
    ? `was killed (${exit.signal})`
    : exit?.code != null
      ? `exited with code ${exit.code}`
      : 'disconnected'
  const last = stderr.at(-1)
  return (
    `Kiro CLI ${how}.${last ? ` Last output: ${last}` : ''} ` +
    'Send your message again to restart it and resume this session, or run `kiro-cli doctor` if it keeps happening.'
  )
}

export class KiroAcpSession {
  private sessions = new Map<string, KiroEntry>()
  /** Background reaps still terminating a child; awaited by `whenIdle()`. */
  private reaping = new Set<Promise<unknown>>()
  private readonly log: NonNullable<KiroSessionDeps['log']>

  constructor(private readonly deps: KiroSessionDeps) {
    this.log = deps.log ?? defaultLog
  }

  // ── Facade surface (AgentSessionImpl) ──────────────────────────────────────

  async start(opts: KiroStartOpts): Promise<string> {
    const { conversationId } = opts
    if (this.sessions.has(conversationId)) this.stop(conversationId)
    const cwd = this.deps.resolveCwd(opts.cwd)
    const approvals = new KiroApprovals()
    const tools = new KiroClientTools({
      roots: () => entry.roots,
      sessionId: () => entry.sessionId,
      approvals,
      spawnEnv: () => this.deps.spawnEnv(),
      log: (event, meta) => this.log(event, conversationId, meta)
    })
    const entry: KiroEntry = {
      conversationId,
      terminalId: `stream:${conversationId}`,
      cwd,
      model: opts.model?.trim() || undefined,
      agentLabel: opts.agentLabel ?? 'Kiro',
      sessionId: opts.resumeSessionId,
      link: null,
      spawning: null,
      connecting: null,
      turn: null,
      events: createKiroEventState(),
      roots: kiroAllowedRoots(cwd),
      approvals,
      tools,
      dead: false,
      startedEmitted: false,
      idleTimer: null,
      startedAt: Date.now()
    }
    this.sessions.set(conversationId, entry)
    this.log('start', conversationId, { resume: !!opts.resumeSessionId, model: entry.model })
    try {
      await this.ensureLink(entry)
    } catch (err) {
      const message = errorMessage(err)
      // Stopped (or replaced) mid-start: stop() already reported the end.
      if (this.sessions.get(conversationId) !== entry) throw new Error(message)
      entry.dead = true
      this.sessions.delete(conversationId)
      this.emit(entry, { type: 'agent:error', message })
      throw new Error(message)
    }
    this.resetIdleTimer(entry)
    return entry.terminalId
  }

  sendUser(conversationId: string, text: string, images?: AgentImageBlock[]): boolean {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) {
      this.log('sendUser', conversationId, { status: 'rejected', reason: 'dead-or-missing' })
      return false
    }
    // KAS rejects a second in-flight prompt for one session; say so up front.
    if (entry.turn) {
      this.log('sendUser', conversationId, { status: 'rejected', reason: 'turn-in-flight' })
      return false
    }
    const prompt: ContentBlock[] = [
      ...(text ? [{ type: 'text' as const, text }] : []),
      ...(images ?? []).map((img) => ({
        type: 'image' as const,
        data: img.source.data,
        mimeType: img.source.media_type
      }))
    ]
    let resolveDone!: () => void
    const turn: KiroTurn = {
      settled: false,
      cancelRequested: false,
      stallMessage: null,
      watchdog: null,
      stall: initialCascadeStallState(Date.now()),
      inboundSeen: 0,
      done: new Promise<void>((r) => (resolveDone = r)),
      resolveDone
    }
    entry.turn = turn
    this.clearIdleTimer(entry)
    this.emit(entry, {
      type: 'turn:start',
      message: '',
      model: entry.model,
      sessionId: entry.sessionId
    })
    void this.runTurn(entry, turn, prompt)
    return true
  }

  interrupt(conversationId: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry?.turn || entry.dead) return
    this.log('interrupt', conversationId)
    void this.cancelTurn(entry, entry.turn)
  }

  /** Not applied yet: WS28-7 maps Kleron's permission modes onto Kiro's `autopilot` option. */
  setPermissionMode(): boolean {
    return false
  }

  /** Kiro's option-list permissions resolve through WS28-7's broker, not here. */
  respondToPermission(): boolean {
    return false
  }

  stop(conversationId: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry) return
    this.sessions.delete(conversationId)
    this.log('stop', conversationId, { lifetimeMs: Date.now() - entry.startedAt })
    entry.dead = true
    this.clearIdleTimer(entry)
    const turn = entry.turn
    if (turn) this.finishTurn(entry, turn)
    const link = entry.link
    if (link && turn && entry.sessionId) {
      void link.conn.agent.notify('session/cancel', { sessionId: entry.sessionId }).catch(() => {})
    }
    if (link) this.closeLink(entry, link, 'stop')
    if (entry.spawning) this.closeLink(entry, entry.spawning, 'stop')
    this.reapTerminals(entry)
    entry.approvals.clear()
    this.deps.onSessionEnd?.(conversationId)
    this.emit(entry, { type: 'agent:complete', message: 'Session ended' })
    this.deps.broadcast('terminal:exit', { id: entry.terminalId, exitCode: 0 })
  }

  isAlive(conversationId: string): boolean {
    const entry = this.sessions.get(conversationId)
    return !!entry && !entry.dead
  }

  getSessionId(conversationId: string): string | undefined {
    return this.sessions.get(conversationId)?.sessionId
  }

  stopAll(): void {
    for (const conversationId of Array.from(this.sessions.keys())) this.stop(conversationId)
  }

  /** Resolves once every reaped child has exited. For tests and shutdown. */
  async whenIdle(): Promise<void> {
    while (this.reaping.size) await Promise.allSettled([...this.reaping])
  }

  // ── Process + connection ───────────────────────────────────────────────────

  private ensureLink(entry: KiroEntry): Promise<KiroLink> {
    if (entry.link && !entry.link.down) return Promise.resolve(entry.link)
    entry.connecting ??= this.connect(entry).finally(() => {
      entry.connecting = null
    })
    return entry.connecting
  }

  private async connect(entry: KiroEntry): Promise<KiroLink> {
    const { conversationId } = entry
    const proc = this.deps.spawn(entry.cwd, (line) => this.log('stderr', conversationId, { line }))
    let markDown!: (exit: KiroExit | null) => void
    const link: KiroLink = {
      proc,
      conn: null as unknown as ClientConnection,
      loading: false,
      closing: false,
      down: false,
      downed: new Promise((r) => (markDown = r)),
      inbound: 0,
      clientRequestsInFlight: 0,
      replayDropped: 0,
      kiroNotifications: new Map(),
      updateKinds: new Map()
    }

    // Every handler is registered before `initialize` goes out.
    const { tools } = entry
    const handle = <T>(answer: () => T | Promise<T>): Promise<T> =>
      this.trackClientRequest(link, async () => answer())
    const app = client({ name: 'kleron' })
      .onNotification('session/update', ({ params }) => this.onUpdate(entry, link, params))
      .onRequest('session/request_permission', ({ params }) =>
        handle(() => this.answerPermission(entry, params))
      )
      .onRequest('fs/read_text_file', ({ params }) => handle(() => tools.readTextFile(params)))
      .onRequest('fs/write_text_file', ({ params }) => handle(() => tools.writeTextFile(params)))
      .onRequest('terminal/create', ({ params }) => handle(() => tools.createTerminal(params)))
      .onRequest('terminal/output', ({ params }) => handle(() => tools.terminalOutput(params)))
      .onRequest('terminal/wait_for_exit', ({ params }) => handle(() => tools.waitForExit(params)))
      .onRequest('terminal/kill', ({ params }) => handle(() => tools.killTerminal(params)))
      .onRequest('terminal/release', ({ params }) => handle(() => tools.releaseTerminal(params)))
    link.conn = app.connect(this.tapInbound(entry, link, proc.stream))
    entry.spawning = link

    const onDown = async (): Promise<void> => {
      if (link.down) return
      link.down = true
      const exit = await Promise.race([proc.exited, delay(EXIT_STATUS_WAIT_MS).then(() => null)])
      markDown(exit)
      this.onLinkDown(entry, link, exit)
    }
    link.conn.signal.addEventListener('abort', () => void onDown(), { once: true })
    void proc.exited.then(() => {
      link.conn.close()
      void onDown()
    })

    try {
      const init = await this.request(link, () =>
        link.conn.agent.request('initialize', {
          protocolVersion: PROTOCOL_VERSION,
          // All three are fully implemented in `clientTools.ts`. With them on,
          // Kiro's read_file, fs_write and execute_bash run through Kleron.
          clientCapabilities: {
            fs: { readTextFile: true, writeTextFile: true },
            terminal: true
          },
          clientInfo: { name: 'kleron', version: this.deps.clientVersion() }
        })
      )
      const kiro = kiroMeta<KiroAgentCapabilitiesMeta>(init.agentCapabilities)
      this.log('initialized', conversationId, {
        protocolVersion: init.protocolVersion,
        loadSession: !!init.agentCapabilities?.loadSession,
        replayMarking: kiro?.replayMarking === true
      })
      if (kiro?.replayMarking !== true) throw new KiroLinkError(KIRO_V3_REQUIRED_MESSAGE)

      const mcpServers = (await this.deps.mcpServers?.(conversationId)) ?? []
      const extraDirs = this.deps.additionalDirectories?.(conversationId) ?? []
      // The roots Kiro is told about are exactly the roots Kleron allows.
      entry.roots = kiroAllowedRoots(entry.cwd, extraDirs)
      const common = {
        cwd: entry.cwd,
        mcpServers,
        ...(extraDirs.length ? { additionalDirectories: extraDirs } : {})
      }

      let sessionId: string | undefined
      const resumeId = entry.sessionId
      if (resumeId && init.agentCapabilities?.loadSession) {
        link.loading = true
        try {
          await this.request(link, () =>
            link.conn.agent.request('session/load', { ...common, sessionId: resumeId })
          )
          sessionId = resumeId
          this.log('session-load', conversationId, { replayDropped: link.replayDropped })
        } catch (err) {
          if (link.down) throw err
          this.log('session-load-failed', conversationId, { error: errorMessage(err) })
        } finally {
          link.loading = false
        }
      }
      if (!sessionId) {
        const meta: KiroSessionNewMeta = {
          shellType: kiroShell().type,
          ...(entry.model ? { modelId: entry.model } : {})
        }
        const created = await this.request(link, () =>
          link.conn.agent.request('session/new', { ...common, _meta: { kiro: meta } })
        )
        sessionId = created.sessionId
        this.log('session-new', conversationId, { resumeRequested: !!resumeId })
        if (resumeId) {
          this.emit(entry, {
            type: 'agent:warning',
            message:
              "Kiro couldn't restore this chat's previous session, so it continues in a new Kiro session without that context."
          })
        }
      }
      if (entry.dead) throw new KiroLinkError('The Kiro session was stopped while it was starting.')
      entry.sessionId = sessionId
      entry.link = link
      entry.spawning = null
      if (!entry.startedEmitted) {
        entry.startedEmitted = true
        this.emit(entry, {
          type: 'agent:started',
          message: `Agent started (${entry.model ?? 'Kiro'})`,
          model: entry.model,
          sessionId
        })
      }
      return link
    } catch (err) {
      const transportDropped = !link.closing && (link.down || link.conn.signal.aborted)
      if (entry.spawning === link) entry.spawning = null
      if (!link.closing) this.closeLink(entry, link, 'connect-failed')
      if (err instanceof KiroLinkError) throw err
      if (transportDropped)
        throw new KiroLinkError(describeExit(await link.downed, proc.stderrTail()))
      throw new KiroLinkError(`Kiro CLI couldn't start a session: ${errorMessage(err)}`)
    }
  }

  /**
   * Run an ACP request, but if the transport drops underneath it, reject only
   * once the exit status is known, so the caller can describe the exit.
   */
  private async request<T>(link: KiroLink, send: () => Promise<T>): Promise<T> {
    try {
      return await send()
    } catch (err) {
      if (err instanceof RequestError || !(link.down || link.conn.signal.aborted)) throw err
      await link.downed
      throw err
    }
  }

  /**
   * Watch inbound traffic before the SDK sees it: every message is stall
   * progress, `_kiro/*` notifications are counted (Kleron ignores them), and an
   * unknown agent-to-client request is logged (the SDK answers it with
   * method-not-found, so Kiro never hangs on it).
   */
  private tapInbound(entry: KiroEntry, link: KiroLink, stream: Stream): Stream {
    const tap = new TransformStream<AnyMessage, AnyMessage>({
      transform: (msg, controller) => {
        link.inbound++
        const m = msg as { method?: string; id?: unknown }
        if (m.method && m.id != null) {
          if (!HANDLED_CLIENT_REQUESTS.has(m.method)) {
            this.log('unknown-request', entry.conversationId, { method: m.method })
          }
        } else if (m.method?.startsWith('_kiro')) {
          bump(link.kiroNotifications, m.method)
        }
        controller.enqueue(msg)
      }
    })
    return { readable: stream.readable.pipeThrough(tap), writable: stream.writable }
  }

  private async trackClientRequest<T>(link: KiroLink, answer: () => Promise<T>): Promise<T> {
    link.clientRequestsInFlight++
    try {
      return await answer()
    } finally {
      link.clientRequestsInFlight--
    }
  }

  private async answerPermission(
    entry: KiroEntry,
    params: RequestPermissionRequest
  ): Promise<RequestPermissionResponse> {
    if (this.deps.onPermission) {
      const response = await this.deps.onPermission(entry.conversationId, params)
      // Recorded before the reply goes out: Kiro's `terminal/create` follows it.
      entry.approvals.record(params, response)
      return response
    }
    const reject =
      params.options.find((o) => o.kind === 'reject_once') ??
      params.options.find((o) => o.kind.startsWith('reject'))
    this.log('permission-rejected', entry.conversationId, { reason: 'no-handler' })
    return reject
      ? { outcome: { outcome: 'selected', optionId: reject.optionId } }
      : { outcome: { outcome: 'cancelled' } }
  }

  private onUpdate(entry: KiroEntry, link: KiroLink, params: SessionNotification): void {
    const { update } = params
    // Replayed transcript is already in chat.db. Drop it before normalization.
    if (kiroMeta<KiroUpdateMeta>(update)?.replay === true) {
      link.replayDropped++
      return
    }
    if (link.loading && TRANSCRIPT_UPDATES.has(update.sessionUpdate)) {
      link.replayDropped++
      return
    }
    bump(link.updateKinds, update.sessionUpdate)
    // A `session_info_update` of kind `turn_end` is informational: only the
    // `session/prompt` response settles a turn.
    // Transcript outside a turn has no bubble to land in; titles, usage and
    // config changes may arrive between turns.
    if (entry.turn || !TRANSCRIPT_UPDATES.has(update.sessionUpdate)) {
      for (const event of normalizeKiroUpdate(update, entry.events, { cwd: entry.cwd })) {
        this.emit(entry, event)
      }
    }
    this.deps.onUpdate?.(entry.conversationId, update)
  }

  /**
   * Close a link on purpose (stop, idle reap, stall recycle, failed connect)
   * and reap its child in the background.
   */
  private closeLink(entry: KiroEntry, link: KiroLink, reason: string): void {
    link.closing = true
    if (entry.link === link) entry.link = null
    link.conn.close()
    this.track(
      link.proc.terminate().then((exit) => {
        this.log('reaped', entry.conversationId, { reason, ...exit })
      })
    )
  }

  /** Kill and forget every client terminal the entry owns, in the background. */
  private reapTerminals(entry: KiroEntry): void {
    if (entry.tools.terminalCount) this.track(entry.tools.releaseAll())
  }

  /** Background work `whenIdle()` waits for. */
  private track(reap: Promise<unknown>): void {
    this.reaping.add(reap)
    void reap.finally(() => this.reaping.delete(reap))
  }

  private onLinkDown(entry: KiroEntry, link: KiroLink, exit: KiroExit | null): void {
    if (entry.link === link) entry.link = null
    this.log('link-down', entry.conversationId, {
      expected: link.closing,
      code: exit?.code,
      signal: exit?.signal,
      replayDropped: link.replayDropped,
      updates: Object.fromEntries(link.updateKinds),
      kiro: Object.fromEntries(link.kiroNotifications)
    })
    this.reapTerminals(entry)
    this.deps.onProcessExit?.(entry.conversationId)
    if (link.closing) return
    // The transport died without us asking. Make sure the child is gone too.
    void link.proc.terminate()
    const turn = entry.turn
    if (!turn || turn.settled) {
      // Idle when it died: the next send re-spawns and loads, like an idle reap.
      return
    }
    this.finishTurn(entry, turn)
    entry.dead = true
    this.emit(entry, { type: 'agent:error', message: describeExit(exit, link.proc.stderrTail()) })
  }

  // ── Turns ──────────────────────────────────────────────────────────────────

  private async runTurn(entry: KiroEntry, turn: KiroTurn, prompt: ContentBlock[]): Promise<void> {
    let link: KiroLink
    try {
      link = await this.ensureLink(entry)
    } catch (err) {
      if (turn.settled || entry.dead) return
      this.finishTurn(entry, turn)
      entry.dead = true
      this.emit(entry, { type: 'agent:error', message: errorMessage(err) })
      return
    }
    if (turn.settled) return
    if (turn.cancelRequested) {
      this.settleTurn(entry, turn, 'interrupted')
      return
    }
    this.armWatchdog(entry, turn, link)
    try {
      const res = await this.request(link, () =>
        link.conn.agent.request('session/prompt', { sessionId: entry.sessionId!, prompt })
      )
      this.settleTurn(entry, turn, res.stopReason === 'cancelled' ? 'interrupted' : '')
    } catch (err) {
      // A dropped transport is onLinkDown's to report.
      if (turn.settled || link.down) return
      const message = `Kiro couldn't complete this turn: ${errorMessage(err)}`
      this.settleTurn(entry, turn, '', message)
    }
  }

  /**
   * `session/cancel`, then wait for the prompt to settle. A child that ignores
   * the cancel is wedged: settle locally and recycle it, so the next send gets
   * a fresh process that loads the same session.
   */
  private async cancelTurn(entry: KiroEntry, turn: KiroTurn): Promise<void> {
    if (turn.settled || turn.cancelRequested) return turn.done
    turn.cancelRequested = true
    const link = entry.link
    if (!link || !entry.sessionId) return turn.done // runTurn checks the flag once connected
    void link.conn.agent.notify('session/cancel', { sessionId: entry.sessionId }).catch(() => {})
    // Kiro neither kills nor releases its terminals on cancel, and leaves
    // `wait_for_exit` pending. Killing them settles those waits.
    this.track(entry.tools.killAll())
    const graceMs = this.deps.cancelGraceMs ?? DEFAULT_CANCEL_GRACE_MS
    const settled = await Promise.race([
      turn.done.then(() => true),
      delay(graceMs).then(() => false)
    ])
    if (settled || turn.settled) return
    this.log('cancel-ignored', entry.conversationId, { graceMs })
    this.settleTurn(entry, turn, 'interrupted')
    if (entry.link === link) this.closeLink(entry, link, 'cancel-ignored')
  }

  private armWatchdog(entry: KiroEntry, turn: KiroTurn, link: KiroLink): void {
    const timeoutMs = this.deps.turnTimeoutMs()
    turn.stall = initialCascadeStallState(Date.now())
    turn.inboundSeen = link.inbound
    const tickMs = this.deps.watchdogTickMs ?? Math.min(5000, Math.max(50, timeoutMs / 4))
    turn.watchdog = setInterval(() => {
      if (turn.settled || turn.cancelRequested) return
      const plan = planCascadeStallResponse(
        {
          now: Date.now(),
          consumed: link.inbound - turn.inboundSeen,
          remaining: 0,
          // Kleron still answering one of Kiro's requests (a permission card,
          // a running shell) is liveness on our side: never a stall.
          pendingStep:
            link.clientRequestsInFlight > 0
              ? { status: 'client-request', fingerprint: String(link.clientRequestsInFlight) }
              : null
        },
        turn.stall,
        { idleStallMs: timeoutMs, pendingStepStallMs: Number.POSITIVE_INFINITY, maxNudges: 0 }
      )
      turn.inboundSeen = link.inbound
      turn.stall = plan.state
      if (plan.action !== 'give-up') return
      const seconds = Math.round(plan.idleMs / 1000)
      this.log('stall', entry.conversationId, { idleMs: plan.idleMs, timeoutMs })
      turn.stallMessage =
        `Kiro made no progress for ${seconds}s, so Kleron cancelled the turn. ` +
        'Send your message again, or raise Settings → Agent runtimes → Kiro → Turn Timeout if this task needs longer.'
      void this.cancelTurn(entry, turn)
    }, tickMs)
    turn.watchdog.unref?.()
  }

  /** Mark a turn settled without emitting anything. Returns false if it already was. */
  private finishTurn(entry: KiroEntry, turn: KiroTurn): boolean {
    if (turn.settled) return false
    turn.settled = true
    entry.events.tools.clear()
    entry.approvals.endTurn()
    this.reapTerminals(entry)
    if (turn.watchdog) clearInterval(turn.watchdog)
    turn.watchdog = null
    if (entry.turn === turn) entry.turn = null
    turn.resolveDone()
    return true
  }

  /** Close a turn with exactly one `turn:end`, preceded by a warning card if any. */
  private settleTurn(
    entry: KiroEntry,
    turn: KiroTurn,
    message: '' | 'interrupted',
    warning?: string
  ): void {
    if (turn.settled) return
    // Close any tool card Kiro left open, before finishTurn clears the map.
    for (const event of settleKiroTurn(entry.events)) this.emit(entry, event)
    this.finishTurn(entry, turn)
    const card = turn.stallMessage ?? warning
    if (card) this.emit(entry, { type: 'agent:warning', message: card })
    this.emit(entry, { type: 'turn:end', message })
    this.log('turn-end', entry.conversationId, {
      message,
      stalled: !!turn.stallMessage,
      ignored: Object.fromEntries(entry.events.ignored)
    })
    entry.events.ignored.clear()
    this.resetIdleTimer(entry)
  }

  // ── Idle reap ──────────────────────────────────────────────────────────────

  private resetIdleTimer(entry: KiroEntry): void {
    this.clearIdleTimer(entry)
    if (entry.dead) return
    entry.idleTimer = setTimeout(() => {
      entry.idleTimer = null
      if (entry.dead || this.sessions.get(entry.conversationId) !== entry) return
      if (entry.turn || (entry.link?.clientRequestsInFlight ?? 0) > 0) {
        this.resetIdleTimer(entry)
        return
      }
      const link = entry.link
      if (!link) return
      this.log('idle-reap', entry.conversationId, { idleTimeoutMs: this.deps.idleTimeoutMs() })
      this.closeLink(entry, link, 'idle')
    }, this.deps.idleTimeoutMs())
    entry.idleTimer.unref?.()
  }

  private clearIdleTimer(entry: KiroEntry): void {
    if (entry.idleTimer) clearTimeout(entry.idleTimer)
    entry.idleTimer = null
  }

  private emit(entry: KiroEntry, partial: Omit<StreamEvent, 'agentId' | 'timestamp'>): void {
    this.deps.emit({
      ...partial,
      agentId: entry.terminalId,
      agentLabel: partial.agentLabel ?? entry.agentLabel,
      timestamp: Date.now()
    })
  }
}
