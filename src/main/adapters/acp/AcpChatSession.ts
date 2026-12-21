/**
 * AcpChatSession: a chat over ACP, one agent process per Kleron conversation.
 * Kiro (`kiro-cli acp`, spec `kiro-cli-acp-integration`, "Runtime shape") and
 * Antigravity (`agy acp`, WS40-5) both run on it; what differs per agent comes
 * in through its {@link AcpChatProfile}.
 *
 * The official ACP SDK owns framing, request ids and validation. This class
 * owns the process lifecycle around it:
 *
 * - **start** spawns, initializes (the profile's gate and sign-in run here),
 *   then forks the resume id (`session/fork`, when asked and the agent
 *   advertises it), `session/load`s it, or opens a `session/new`, and reports
 *   the agent's session id via `agent:started` so it lands in the brand-keyed
 *   `sessionIds` like any other brand. Nothing here reads the agent's own
 *   storage.
 * - **turns** are `session/prompt` requests. The prompt *response* settles the
 *   turn, exactly once; an agent's own turn-end notification does not.
 * - **replay**: updates a `session/load` replays are dropped before
 *   normalization (the profile's marker, or any transcript while the load is
 *   pending), so history already in chat.db never reaches `parser:event` /
 *   TurnJournal a second time. Live updates become StreamEvents in `events.ts`.
 * - **stall**: a turn with no inbound traffic for the turn timeout is
 *   cancelled and settled with an actionable warning. Agent-to-client requests
 *   Kleron is still answering (a permission card, a running shell) count as
 *   liveness, never as a stall.
 * - **idle**: the process is reaped after the idle timeout; the entry
 *   survives, and the next send re-spawns and loads the same session.
 * - **crash**: an unexpected exit mid-turn settles that turn with one
 *   `agent:error` and marks the entry dead (the renderer re-starts it with the
 *   resume id). There is no fallback to another brand.
 * - **permissions** go through `permissions.ts` (policy pre-check, then the
 *   shared permission card). Kleron's permission mode maps onto the agent's
 *   config options through the profile, re-applied after every new/load/fork.
 * - **Kleron MCP** (WS28-8): each process gets its own conversation-scoped
 *   endpoint, declared as an HTTP `mcpServers` entry on its `session/new`,
 *   `session/load`, or `session/fork` (agents don't persist client-supplied
 *   servers), and released by token when that process goes (stop, idle reap,
 *   crash). Releasing by token means a late exit can never revoke the endpoint
 *   of the process that replaced it. The experience-mode steer rides ahead of
 *   the prompt, as it does for the per-turn CLIs.
 *
 * Electron-free (vitest has no electron stub): everything electron-bound comes
 * in through {@link AcpSessionDeps}; each adapter's `session.ts` wires the real ones.
 */
import {
  client,
  PROTOCOL_VERSION,
  RequestError,
  type AnyMessage,
  type ClientConnection,
  type ContentBlock,
  type InitializeResponse,
  type JsonRpcId,
  type McpServer,
  type PromptResponse,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type SessionConfigOption,
  type SessionNotification,
  type Stream
} from '@agentclientprotocol/sdk'
import type { AgentImageBlock } from '../../../shared/agentImages'
import {
  modeSkipsHost,
  type ClaudePermissionMode,
  type PermissionDecision,
  type ToolGate
} from '../../../shared/permissions'
import { createRepeatCollapser, type RepeatCollapser } from '../../../shared/diagnostics'
import type { StreamEvent } from '../../../shared/streamEvents'
import { initialStallState, planStallResponse, type StallState } from './stallWatchdog'
import type { AcpExit, AcpProcess } from './acpProcess'
import {
  abandonAcpBackgroundCalls,
  acpConfigOptions,
  createAcpEventState,
  isLiveBackgroundCall,
  normalizeAcpUpdate,
  settleAcpTurn,
  type AcpEvent,
  type AcpEventState
} from './events'
import { acpAllowedRoots } from './executionPolicy'
import { recordAgentOom } from '../../platform/agentContainment'
import { formatAgentOomMessage } from '../../../shared/agentMemory'
import { SessionRegistry, type IdleTimer, type SessionEntryBase } from '../sessionLifecycle'
import type {
  AcpPermissionMode,
  AcpConfig,
  AcpClientSide,
  AcpLinkContext,
  AcpChatProfile,
  AcpSessionDeps,
  AcpMcpAttachment,
  AcpStartOpts
} from './chatProfile'
import { AcpPermissions, acpGateAllowed, acpHandlerDecide } from './permissions'

/**
 * The fs/terminal requests a profile's client side answers. Anything else but
 * `session/request_permission` gets method-not-found from the SDK.
 */
const CLIENT_SIDE_REQUESTS = new Set([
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

/** How long `session/cancel` may take to settle the prompt (observed: ~6 ms on Kiro). */
const DEFAULT_CANCEL_GRACE_MS = 5000
/** How long to wait for the exit status after the transport drops. */
const EXIT_STATUS_WAIT_MS = 1000

/** What `session/new`, `load` and `fork` share. */
interface AcpSessionParams {
  cwd: string
  mcpServers: McpServer[]
  additionalDirectories?: string[]
}

/** A live process plus its ACP connection. Replaced on re-spawn. */
interface AcpLink<P extends AcpProcess> {
  proc: P
  conn: ClientConnection
  /** True between sending `session/load` and its response. */
  loading: boolean
  /** Set by stop / idle reap / stall recycle, so the exit isn't treated as a crash. */
  closing: boolean
  down: boolean
  /** Resolves with the exit status once the link is down. */
  downed: Promise<AcpExit | null>
  inbound: number
  clientRequestsInFlight: number
  replayDropped: number
  vendorNotifications: Map<string, number>
  updateKinds: Map<string, number>
  /** This process's Kleron MCP endpoint; null once released. */
  mcp: AcpMcpAttachment | null
  /** Kleron's server status, as the agent last reported it. */
  mcpStatus: string | undefined
}

interface AcpTurn {
  settled: boolean
  cancelRequested: boolean
  /** Set by the watchdog; becomes the settle warning. */
  stallMessage: string | null
  watchdog: ReturnType<typeof setInterval> | null
  turnCleanup: (() => void) | null
  stall: StallState
  inboundSeen: number
  /** The turn has shown reply text (so a later failure prefix is just text). */
  sawProse: boolean
  /** The in-band failure text the profile's `turnFailure` caught, accumulating. */
  failureText: string | null
  /**
   * The tool whose request was just declined, until the agent shows anything
   * after it. Still set when the turn ends: the rejection ended it.
   */
  declined: { toolCallId: string; label: string; policyDenied?: boolean } | null
  done: Promise<void>
  resolveDone: () => void
}

interface AcpEntry<P extends AcpProcess> extends SessionEntryBase {
  conversationId: string
  terminalId: string
  cwd: string
  projectRoot: string | undefined
  model: string | undefined
  effort: string | undefined
  agentLabel: string
  /** The resume anchor: the live ACP session id, kept across re-spawns. */
  sessionId: string | undefined
  /**
   * One-shot: fork `sessionId` on the next open instead of loading it.
   * Cleared once that open finishes, so a later re-spawn loads the new id.
   */
  forkPending: boolean
  link: AcpLink<P> | null
  /** A link still initializing, so stop() can reap it before it is live. */
  spawning: AcpLink<P> | null
  connecting: Promise<AcpLink<P>> | null
  turn: AcpTurn | null
  /** Tool-call patches and ignored-kind counts for `events.ts`. Outlives re-spawns. */
  events: AcpEventState
  /** What the agent may touch: the cwd plus the `additionalDirectories` last sent. */
  roots: string[]
  /** fs/terminal handlers and their approvals, when the profile vends them. */
  client: AcpClientSide | null
  /** `session/request_permission` correlation, policy pre-check and pending cards. */
  permissions: AcpPermissions
  /** A permission handler or tool gate answers this session, so no mode may skip it. */
  gated: boolean
  /** The session's tool gate, for a profile that also gates through a hook (agy). */
  toolGate: ToolGate | undefined
  permissionMode: AcpPermissionMode
  config: AcpConfig
  /** Settles once queued `session/set_config_option` calls are done. A turn waits on it. */
  configApplied: Promise<void>
  /** A plan-mode failure has been reported this session. */
  planWarned: boolean
  /** The stale-model fallback has been reported this session. */
  modelWarned: boolean
  /** A Kleron MCP connection failure has been reported this session. */
  mcpWarned: boolean
  /** The mode steer this session last saw; reset when a new session starts. */
  modeSteerSent: string | undefined
  /** Drops the card of a native question the last turn ended on (agy `ask_question`). */
  turnQuestion: AbortController | null
  startedEmitted: boolean
  /** Per-conversation stderr repeat collapser (WS31-2): isolated across chats and restarts. */
  stderrCollapse: RepeatCollapser
  startedAt: number
}

/** A start/connect failure whose message is already actionable. */
export class AcpLinkError extends Error {}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function bump(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1)
}

const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/**
 * Normalize an ACP stderr line into a collapse key (WS31-2): strip leading
 * ISO/bracketed timestamps and PID prefixes so timestamped repeat floods still
 * collapse, then bound the key length at 200 chars.
 */
export function normalizeStderrCollapseKey(line: string): string {
  return line
    .replace(
      /^\[?\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\]?\s*/i,
      ''
    )
    .replace(/^(?:\[(?:pid[=:\s]*)?\d+\]|pid[=:\s]*\d+)\s*/i, '')
    .slice(0, 200)
}

export class AcpChatSession<P extends AcpProcess = AcpProcess> {
  private sessions = new SessionRegistry<AcpEntry<P>>()
  /** Background reaps still terminating a child; awaited by `whenIdle()`. */
  private reaping = new Set<Promise<unknown>>()
  private readonly log: NonNullable<AcpSessionDeps['log']>
  private readonly name: string

  constructor(
    private readonly deps: AcpSessionDeps<P>,
    private readonly profile: AcpChatProfile<P>
  ) {
    this.name = profile.dialect.agentName
    this.log =
      deps.log ??
      ((event, conversationId, meta) =>
        console.log(
          `${profile.logTag} ${JSON.stringify({ event, conversationId, ts: Date.now(), ...meta })}`
        ))
  }

  // ── Facade surface (AgentSessionImpl) ──────────────────────────────────────

  async start(opts: AcpStartOpts): Promise<string> {
    const { conversationId, permissionHandler: handler, toolGate } = opts
    if (this.sessions.has(conversationId)) this.stop(conversationId)
    const cwd = this.deps.resolveCwd(opts.cwd)
    const { dialect } = this.profile
    const clientSide =
      this.profile.clientSide?.({
        roots: () => entry.roots,
        sessionId: () => entry.sessionId,
        spawnEnv: () => this.deps.spawnEnv(),
        log: (event, meta) => this.log(event, conversationId, meta)
      }) ?? null
    const permissions = new AcpPermissions({
      conversationId,
      dialect,
      roots: () => entry.roots,
      sessionId: () => entry.sessionId,
      cwd: () => entry.cwd,
      events: () => entry.events,
      emit: (partial) => this.emit(entry, partial),
      decide: handler
        ? acpHandlerDecide(handler, dialect.id)
        : toolGate
          ? acpGateAllowed(dialect.id)
          : this.deps.requestDecision,
      // Kleron's own MCP calls skip the card, but a handler sees every call.
      kleronMcpServer: () => (handler ? undefined : entry.link?.mcp?.server.name),
      // All attached server names (including `widget-<id>` companions) so tool
      // names parse accurately while only `kleron` is ever treated as own-MCP.
      mcpServers: () => this.attachedMcpServerNames(entry.link?.mcp ?? null),
      toolGate,
      log: (event, meta) => this.log(event, conversationId, meta)
    })
    const entry: AcpEntry<P> = {
      conversationId,
      terminalId: `stream:${conversationId}`,
      cwd,
      projectRoot: opts.projectRoot,
      model: opts.model?.trim() || undefined,
      effort: opts.effort?.trim() || undefined,
      agentLabel: opts.agentLabel ?? this.name,
      sessionId: opts.resumeSessionId,
      forkPending: !!(opts.forkSession && opts.resumeSessionId),
      link: null,
      spawning: null,
      connecting: null,
      turn: null,
      events: createAcpEventState(),
      roots: acpAllowedRoots(cwd),
      client: clientSide,
      permissions,
      gated: !!handler || !!toolGate,
      toolGate,
      // The renderer pushes the real mode right after start; until then, ask.
      permissionMode: 'default',
      config: {
        values: new Map(),
        choices: new Map(),
        baseMode: undefined,
        models: undefined,
        currentModel: undefined
      },
      configApplied: Promise.resolve(),
      planWarned: false,
      modelWarned: false,
      mcpWarned: false,
      modeSteerSent: undefined,
      turnQuestion: null,
      dead: false,
      startedEmitted: false,
      idle: this.idleTimerFor(conversationId),
      // One collapser per conversation entry (WS31-2): bounded by maxKeys
      // eviction, isolated across concurrent conversations, and reset fresh
      // on stop/restart. 60s matches house precedents.
      stderrCollapse: createRepeatCollapser(60_000),
      startedAt: Date.now()
    }
    this.sessions.set(conversationId, entry)
    this.log('start', conversationId, {
      resume: !!opts.resumeSessionId,
      model: entry.model,
      effort: entry.effort
    })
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
    entry.idle.reset()
    return entry.terminalId
  }

  sendUser(conversationId: string, text: string, images?: AgentImageBlock[]): boolean {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) {
      this.log('sendUser', conversationId, { status: 'rejected', reason: 'dead-or-missing' })
      return false
    }
    // Agents reject a second in-flight prompt for one session; say so up front.
    if (entry.turn) {
      this.log('sendUser', conversationId, { status: 'rejected', reason: 'turn-in-flight' })
      return false
    }
    // This prompt answers any question the last turn ended on: its card has to go.
    this.dropTurnQuestion(entry)
    const prompt: ContentBlock[] = [
      ...(text ? [{ type: 'text' as const, text }] : []),
      ...(images ?? []).map((img) => ({
        type: 'image' as const,
        data: img.source.data,
        mimeType: img.source.media_type
      }))
    ]
    let resolveDone!: () => void
    const turn: AcpTurn = {
      settled: false,
      cancelRequested: false,
      stallMessage: null,
      watchdog: null,
      turnCleanup: null,
      stall: initialStallState(Date.now()),
      inboundSeen: 0,
      sawProse: false,
      failureText: null,
      declined: null,
      done: new Promise<void>((r) => (resolveDone = r)),
      resolveDone
    }
    entry.turn = turn
    entry.idle.clear()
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

  /**
   * Map the composer's mode onto the agent (the profile's `configFor`). Applied now
   * when the process is up, else after the next new/load; a turn waits for it.
   */
  setPermissionMode(conversationId: string, mode: ClaudePermissionMode): boolean {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) return false
    if (entry.gated && modeSkipsHost(mode)) {
      this.log('permission-mode-refused', conversationId, { requested: mode, reason: 'gated' })
      return false
    }
    entry.permissionMode = this.kleronMode(mode)
    this.log('permission-mode', conversationId, { requested: mode, mode: entry.permissionMode })
    const link = entry.link
    if (link && !link.down) void this.applyConfig(entry, link)
    return true
  }

  /**
   * A live permission card is a broker interaction, answered before the facade
   * is reached. What lands here is a dismissed policy card (the agent already has its
   * `reject_once`) or a reply for a request already settled: both are no-ops.
   */
  respondToPermission(conversationId: string, decision: PermissionDecision): boolean {
    this.log('permission-stale', conversationId, {
      requestId: decision.requestId,
      policyCard: AcpPermissions.isPolicyCard(decision.requestId)
    })
    return false
  }

  stop(conversationId: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry) return
    this.sessions.delete(conversationId)
    this.flushStderrRepeats(entry)
    this.log('stop', conversationId, { lifetimeMs: Date.now() - entry.startedAt })
    entry.dead = true
    entry.idle.clear()
    const turn = entry.turn
    if (turn) this.finishTurn(entry, turn)
    entry.permissions.cancelAll('stop')
    this.dropTurnQuestion(entry)
    const link = entry.link
    if (link && turn && entry.sessionId) {
      void link.conn.agent.notify('session/cancel', { sessionId: entry.sessionId }).catch(() => {
        // the agent transport may already be down; cancel is advisory and the link closes next
      })
    }
    if (link) this.closeLink(entry, link, 'stop')
    if (entry.spawning) this.closeLink(entry, entry.spawning, 'stop')
    this.reapTerminals(entry)
    entry.client?.clear()
    this.deps.onSessionEnd?.(conversationId)
    this.emit(entry, { type: 'agent:complete', message: 'Session ended' })
    this.deps.broadcast('terminal:exit', { id: entry.terminalId, exitCode: 0 })
  }

  isAlive(conversationId: string): boolean {
    return this.sessions.isAlive(conversationId)
  }

  getSessionId(conversationId: string): string | undefined {
    return this.sessions.get(conversationId)?.sessionId
  }

  /** Whether a session is gated, and its tool gate if it has one. */
  protected gateOf(conversationId: string): { gated: boolean; toolGate?: ToolGate } {
    const entry = this.sessions.get(conversationId)
    return { gated: !!entry?.gated, toolGate: entry?.toolGate }
  }

  /** A session config option's current value, as the agent last reported it. */
  protected configValue(conversationId: string, id: string): string | undefined {
    return this.sessions.get(conversationId)?.config.values.get(id)
  }

  stopAll(): void {
    for (const conversationId of this.sessions.ids()) this.stop(conversationId)
  }

  /** Resolves once every reaped child has exited. For tests and shutdown. */
  async whenIdle(): Promise<void> {
    while (this.reaping.size) await Promise.allSettled([...this.reaping])
  }

  // ── Process + connection ───────────────────────────────────────────────────

  private ensureLink(entry: AcpEntry<P>): Promise<AcpLink<P>> {
    if (entry.link && !entry.link.down) return Promise.resolve(entry.link)
    entry.connecting ??= this.connect(entry).finally(() => {
      entry.connecting = null
    })
    return entry.connecting
  }

  /**
   * Spawn the agent, initialize it, and open its session: fork a Familiar run's
   * session, else load the chat's previous one, else start a new one. Every
   * failure closes the link and becomes an `AcpLinkError` that says why.
   */
  private async connect(entry: AcpEntry<P>): Promise<AcpLink<P>> {
    const { conversationId } = entry
    const link = await this.spawnLink(entry)
    const proc = link.proc
    const ctx: AcpLinkContext<P> = {
      conversationId,
      proc,
      gated: entry.gated,
      conn: link.conn,
      emit: (partial) => this.emit(entry, partial),
      log: (event, meta) => this.log(event, conversationId, meta),
      request: (send) => this.request(link, send)
    }
    const { profile } = this
    try {
      const init = await this.request(link, () =>
        link.conn.agent.request('initialize', {
          protocolVersion: PROTOCOL_VERSION,
          clientCapabilities: profile.clientCapabilities,
          clientInfo: { name: 'kleron', version: this.deps.clientVersion() }
        })
      )
      this.log('initialized', conversationId, {
        protocolVersion: init.protocolVersion,
        loadSession: !!init.agentCapabilities?.loadSession
      })
      await profile.afterInitialize?.(ctx, init)

      const sessionId = await this.openSession(entry, link, ctx, init)
      if (entry.dead) {
        throw new AcpLinkError(`The ${this.name} session was stopped while it was starting.`)
      }
      entry.sessionId = sessionId
      entry.forkPending = false
      entry.link = link
      entry.spawning = null
      // A fresh process starts from the agent's defaults. The next turn waits
      // for this, under its stall watchdog.
      void this.applyConfig(entry, link)
      if (!entry.startedEmitted) {
        entry.startedEmitted = true
        this.emit(entry, {
          type: 'agent:started',
          message: `Agent started (${entry.model ?? this.name})`,
          model: entry.model,
          sessionId
        })
      }
      return link
    } catch (err) {
      const transportDropped = !link.closing && (link.down || link.conn.signal.aborted)
      if (entry.spawning === link) entry.spawning = null
      if (!link.closing) this.closeLink(entry, link, 'connect-failed')
      if (err instanceof AcpLinkError) throw err
      if (transportDropped) {
        throw new AcpLinkError(profile.describeExit(await link.downed, proc.stderrTail(), proc))
      }
      throw new AcpLinkError(
        profile.describeStartError?.(err, proc) ??
          `${this.name} couldn't start a session: ${errorMessage(err)}`
      )
    }
  }

  /**
   * Spawn the agent process and connect to it, every client handler registered
   * before `initialize` goes out. The link marks itself down when the
   * transport aborts or the process exits.
   */
  private async spawnLink(entry: AcpEntry<P>): Promise<AcpLink<P>> {
    const { conversationId } = entry
    const proc = await this.deps.spawn(
      entry.cwd,
      (line) => {
        // Collapse repeats per conversation (e.g. Muse's per-tool-batch
        // host-notification complaints): first line reports, repeats within
        // the window are held and surface as `repeats` on the next report or
        // on link-down/stop flush. Leading ISO timestamps and PID prefixes are
        // stripped from the key so timestamped floods still collapse.
        const key = normalizeStderrCollapseKey(line)
        const { report, repeats } = entry.stderrCollapse(key, Date.now())
        if (report) this.log('stderr', conversationId, repeats > 0 ? { line, repeats } : { line })
      },
      conversationId
    )
    // Stopped while an async spawn was setting up: nothing will reap this child.
    if (entry.dead || this.sessions.get(conversationId) !== entry) {
      void proc.terminate()
      throw new AcpLinkError(`${this.name} was stopped before it started.`)
    }
    let markDown!: (exit: AcpExit | null) => void
    const link: AcpLink<P> = {
      proc,
      conn: null as unknown as ClientConnection,
      loading: false,
      closing: false,
      down: false,
      downed: new Promise((r) => (markDown = r)),
      inbound: 0,
      clientRequestsInFlight: 0,
      replayDropped: 0,
      vendorNotifications: new Map(),
      updateKinds: new Map(),
      mcp: null,
      mcpStatus: undefined
    }

    const handle = <T>(answer: () => T | Promise<T>): Promise<T> =>
      this.trackClientRequest(link, async () => answer())
    let app = client({ name: 'kleron' })
      .onNotification('session/update', ({ params }) => this.onUpdate(entry, link, params))
      .onRequest('session/request_permission', ({ params, requestId }) =>
        handle(() => this.answerPermission(entry, params, requestId))
      )
    const tools = entry.client
    if (tools) {
      app = app
        .onRequest('fs/read_text_file', ({ params }) => handle(() => tools.readTextFile(params)))
        .onRequest('fs/write_text_file', ({ params }) => handle(() => tools.writeTextFile(params)))
        .onRequest('terminal/create', ({ params }) => handle(() => tools.createTerminal(params)))
        .onRequest('terminal/output', ({ params }) => handle(() => tools.terminalOutput(params)))
        .onRequest('terminal/wait_for_exit', ({ params }) =>
          handle(() => tools.waitForExit(params))
        )
        .onRequest('terminal/kill', ({ params }) => handle(() => tools.killTerminal(params)))
        .onRequest('terminal/release', ({ params }) => handle(() => tools.releaseTerminal(params)))
    }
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
    return link
  }

  /**
   * Attach Kleron's MCP server and open the agent session: a one-shot fork of
   * the Familiar run's (never a load, which would continue it), else a load of
   * the chat's previous one, else a new one. Returns its id.
   */
  private async openSession(
    entry: AcpEntry<P>,
    link: AcpLink<P>,
    ctx: AcpLinkContext<P>,
    init: InitializeResponse
  ): Promise<string> {
    const { conversationId } = entry
    link.mcp = await this.attachMcp(entry)
    // Went down while the endpoint was issued: onLinkDown/closeLink missed it.
    if (link.closing || link.down) this.releaseMcp(link)
    const extraDirs = this.deps.additionalDirectories?.(conversationId) ?? []
    // The roots the agent is told about are exactly the roots Kleron allows.
    entry.roots = acpAllowedRoots(entry.cwd, extraDirs)
    const common: AcpSessionParams = {
      cwd: entry.cwd,
      mcpServers: link.mcp ? [link.mcp.server, ...(link.mcp.extraServers ?? [])] : [],
      ...(extraDirs.length ? { additionalDirectories: extraDirs } : {})
    }

    const resumeId = entry.sessionId
    let opened: { sessionId?: string; loadedEmpty?: boolean } = {}
    if (entry.forkPending && resumeId) {
      if (init.agentCapabilities?.sessionCapabilities?.fork) {
        opened = await this.forkSession(entry, link, ctx, common, resumeId)
      }
    } else if (resumeId && init.agentCapabilities?.loadSession) {
      opened = await this.loadSession(entry, link, ctx, common, resumeId)
    }
    if (opened.sessionId) {
      this.noticeMcpDeclared(entry, link)
      return opened.sessionId
    }

    const { profile } = this
    const wanted = { mode: entry.permissionMode, model: entry.model, effort: entry.effort }
    const meta = profile.newSessionMeta?.(wanted)
    const created = await this.request(link, () =>
      link.conn.agent.request('session/new', { ...common, ...(meta ? { _meta: meta } : {}) })
    )
    // A fresh session has never seen the mode steer.
    entry.modeSteerSent = undefined
    this.recordConfig(entry, created.configOptions)
    this.recordModels(entry, created)
    profile.onSessionOpened?.(ctx, created)
    this.log('session-new', conversationId, { resumeRequested: !!resumeId })
    this.noticeMcpDeclared(entry, link)
    if (entry.forkPending && resumeId) {
      this.emit(entry, {
        type: 'agent:warning',
        message: `${this.name} couldn't fork the Familiar run's session, so this chat starts a new ${this.name} session without that context.`
      })
    } else if (resumeId && !opened.loadedEmpty) {
      this.emit(entry, {
        type: 'agent:warning',
        message: `${this.name} couldn't restore this chat's previous session, so it continues in a new ${this.name} session without that context.`
      })
    }
    return created.sessionId
  }

  /** `session/fork` of `resumeId`; no id when the agent refused it. */
  private async forkSession(
    entry: AcpEntry<P>,
    link: AcpLink<P>,
    ctx: AcpLinkContext<P>,
    common: AcpSessionParams,
    resumeId: string
  ): Promise<{ sessionId?: string }> {
    try {
      const forked = await this.request(link, () =>
        link.conn.agent.request('session/fork', { ...common, sessionId: resumeId })
      )
      this.recordConfig(entry, forked?.configOptions)
      this.recordModels(entry, forked)
      this.profile.onSessionOpened?.(ctx, forked)
      this.log('session-fork', entry.conversationId, {})
      return { sessionId: forked.sessionId }
    } catch (err) {
      if (link.down) throw err
      this.log('session-fork-failed', entry.conversationId, { error: errorMessage(err) })
      return {}
    }
  }

  /**
   * `session/load` of `resumeId`. Kiro answers a load of an id it doesn't have
   * with an empty session: nothing replayed means nothing restored, so no id
   * comes back (a new session opens, and a caller holding fallback context, a
   * Familiar reply, sends it) and `loadedEmpty` spares the lost-context warning.
   */
  private async loadSession(
    entry: AcpEntry<P>,
    link: AcpLink<P>,
    ctx: AcpLinkContext<P>,
    common: AcpSessionParams,
    resumeId: string
  ): Promise<{ sessionId?: string; loadedEmpty?: boolean }> {
    link.loading = true
    try {
      const loaded = await this.request(link, () =>
        link.conn.agent.request('session/load', { ...common, sessionId: resumeId })
      )
      this.recordConfig(entry, loaded?.configOptions)
      this.recordModels(entry, loaded)
      this.log('session-load', entry.conversationId, { replayDropped: link.replayDropped })
      if (link.replayDropped === 0) return { loadedEmpty: true }
      this.profile.onSessionOpened?.(ctx, loaded)
      return { sessionId: resumeId }
    } catch (err) {
      if (link.down) throw err
      this.log('session-load-failed', entry.conversationId, { error: errorMessage(err) })
      return {}
    } finally {
      link.loading = false
    }
  }

  /**
   * Run an ACP request, but if the transport drops underneath it, reject only
   * once the exit status is known, so the caller can describe the exit.
   */
  private async request<T>(link: AcpLink<P>, send: () => Promise<T>): Promise<T> {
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
   * progress, vendor notifications (`_kiro/*`) are counted and handed to the
   * profile, and an unknown agent-to-client request is logged (the SDK answers
   * it with method-not-found, so the agent never hangs on it).
   */
  private tapInbound(entry: AcpEntry<P>, link: AcpLink<P>, stream: Stream): Stream {
    const tap = new TransformStream<AnyMessage, AnyMessage>({
      transform: (msg, controller) => {
        link.inbound++
        const m = msg as { method?: string; id?: unknown }
        const { vendorPrefix } = this.profile
        if (m.method && m.id != null) {
          const handled =
            m.method === 'session/request_permission' ||
            (!!entry.client && CLIENT_SIDE_REQUESTS.has(m.method))
          if (!handled) this.log('unknown-request', entry.conversationId, { method: m.method })
        } else if (vendorPrefix && m.method?.startsWith(vendorPrefix)) {
          bump(link.vendorNotifications, m.method)
          this.profile.onVendorNotification?.(m.method, (msg as { params?: unknown }).params, {
            kleronServer: link.mcp?.server.name,
            reportMcpStatus: (status, error) => this.onMcpStatus(entry, link, status, error)
          })
        }
        controller.enqueue(msg)
      }
    })
    return { readable: stream.readable.pipeThrough(tap), writable: stream.writable }
  }

  /** Issue this process's Kleron MCP endpoint. Best-effort: a failure never blocks the chat. */
  private async attachMcp(entry: AcpEntry<P>): Promise<AcpMcpAttachment | null> {
    try {
      return (
        (await this.deps.attachMcp?.({
          conversationId: entry.conversationId,
          terminalId: entry.terminalId,
          agentLabel: entry.agentLabel,
          cwd: entry.cwd,
          projectRoot: entry.projectRoot
        })) ?? null
      )
    } catch (err) {
      this.log('mcp-attach-failed', entry.conversationId, { error: errorMessage(err) })
      return null
    }
  }

  private releaseMcp(link: AcpLink<P>): void {
    const mcp = link.mcp
    link.mcp = null
    mcp?.release()
  }

  /**
   * Loud notice for a brand known not to consume the declared MCP bridge
   * (profile `mcpDeclaredNotice`, WS31-19): the declaration was sent and the
   * agent will never dial it, so say so in chat instead of letting the tools
   * be silently absent. Only when a bridge was actually declared.
   */
  private noticeMcpDeclared(entry: AcpEntry<P>, link: AcpLink<P>): void {
    const notice = this.profile.mcpDeclaredNotice
    if (!notice || !link.mcp || entry.mcpWarned) return
    entry.mcpWarned = true
    this.emit(entry, { type: 'agent:warning', message: notice })
  }

  private attachedMcpServerNames(mcp: AcpMcpAttachment | null): string[] | undefined {
    if (!mcp) return undefined
    return [mcp.server.name, ...(mcp.extraServers?.map((s) => s.name) ?? [])]
  }

  /**
   * Log Kleron's server status as the agent reports it (through the profile),
   * and raise one warning per session if it can't reach it. The chat itself
   * carries on without it.
   */
  private onMcpStatus(entry: AcpEntry<P>, link: AcpLink<P>, status: string, raw?: string): void {
    if (!status || status === link.mcpStatus) return
    link.mcpStatus = status
    // The error can quote the endpoint URL, and that carries the session token.
    const error = raw?.replace(/\bhttps?:\/\/\S+/g, '<url>')
    this.log('mcp-status', entry.conversationId, { status, ...(error ? { error } : {}) })
    if (status !== 'failed' || entry.mcpWarned) return
    entry.mcpWarned = true
    this.emit(entry, {
      type: 'agent:warning',
      message:
        `${this.name} couldn't connect to Kleron's tools${error ? ` (${error})` : ''}, so this chat ` +
        "can't use Kleron's questions, task list, kanban, wiki or preview tools. " +
        'Stop the session and send again to reconnect. If it keeps failing, check Settings → Agent Bridge (MCP).'
    })
  }

  private async trackClientRequest<T>(link: AcpLink<P>, answer: () => Promise<T>): Promise<T> {
    link.clientRequestsInFlight++
    try {
      return await answer()
    } finally {
      link.clientRequestsInFlight--
    }
  }

  private async answerPermission(
    entry: AcpEntry<P>,
    params: RequestPermissionRequest,
    rpcId: JsonRpcId
  ): Promise<RequestPermissionResponse> {
    const response = await entry.permissions.answer(params, rpcId)
    // Recorded before the reply goes out: a `terminal/create` may follow it.
    entry.client?.onPermissionAnswered(params, response)
    const { outcome } = response
    const chosen =
      outcome.outcome === 'selected'
        ? params.options.find((o) => o.optionId === outcome.optionId)
        : undefined
    if (entry.turn && chosen?.kind.startsWith('reject')) {
      const title = params.toolCall.title?.trim()
      const policyDenied =
        entry.permissions.takePolicyDenial(params.toolCall.toolCallId) !== undefined
      entry.turn.declined = {
        toolCallId: params.toolCall.toolCallId,
        label: title ? `“${title}”` : 'A permission request',
        ...(policyDenied ? { policyDenied: true } : {})
      }
    }
    return response
  }

  private kleronMode(mode: ClaudePermissionMode): AcpPermissionMode {
    const profileMode = this.profile.modeFor?.(mode, this.deps.allowAutoPermission?.() !== false)
    if (profileMode) return profileMode
    if (mode === 'plan') return 'plan'
    if (mode === 'acceptEdits' || mode === 'bypassPermissions') {
      return this.deps.allowAutoPermission?.() === false ? 'default' : 'auto'
    }
    return 'default'
  }

  /** Note the agent's reported config (new/load/set responses, `config_option_update`). */
  private recordConfig(
    entry: AcpEntry<P>,
    options: readonly SessionConfigOption[] | null | undefined
  ): void {
    if (options?.length) this.deps.onConfigOptions?.(options)
    for (const option of acpConfigOptions(options ?? [])) {
      entry.config.values.set(option.id, option.currentValue)
      entry.config.choices.set(
        option.id,
        option.values.map((v) => v.value)
      )
      if (option.id === 'mode' && option.currentValue !== 'plan') {
        entry.config.baseMode = option.currentValue
      }
    }
  }

  /** Note the standard ACP `models` a new/load/fork result lists (unstable in ACP v1). */
  private recordModels(entry: AcpEntry<P>, result: unknown): void {
    const models = (result as { models?: { availableModels?: unknown; currentModelId?: unknown } })
      ?.models
    if (!models || !Array.isArray(models.availableModels)) return
    entry.config.models = models.availableModels.flatMap((m) => {
      const id = (m as { modelId?: unknown } | null)?.modelId
      return typeof id === 'string' && id ? [id] : []
    })
    if (typeof models.currentModelId === 'string') entry.config.currentModel = models.currentModelId
  }

  /** Queue a sync of the agent's config to the entry's mode. Never rejects. */
  private applyConfig(entry: AcpEntry<P>, link: AcpLink<P>): Promise<void> {
    entry.configApplied = entry.configApplied
      .then(() => this.syncConfig(entry, link))
      .catch((err) => this.log('config-failed', entry.conversationId, { error: errorMessage(err) }))
    return entry.configApplied
  }

  /**
   * Send `session/set_config_option` for each value that differs from what
   * the agent reported, and only for a value it advertised (Kiro accepts
   * unknown values silently). The wanted config is recomputed after every set,
   * since a model change re-advertises its effort values. A failure is logged;
   * only a missed Plan is worth a card, because the agent would then act
   * instead of planning.
   */
  private async syncConfig(entry: AcpEntry<P>, link: AcpLink<P>): Promise<void> {
    this.recoverStaleModel(entry)
    const handled = new Set<string>()
    for (;;) {
      const wanted = { mode: entry.permissionMode, model: entry.model, effort: entry.effort }
      const next = this.profile.configFor(wanted, entry.config).find(([id]) => !handled.has(id))
      if (!next) return
      const [configId, value] = next
      handled.add(configId)
      if (link.down || entry.dead || entry.link !== link || !entry.sessionId) return
      if (entry.config.values.get(configId) === value) continue
      let failure: string | null = null
      if (!entry.config.choices.get(configId)?.includes(value)) {
        failure = `not offered by this ${this.name} version`
      } else {
        try {
          const res = await this.request(link, () =>
            link.conn.agent.request('session/set_config_option', {
              sessionId: entry.sessionId!,
              configId,
              value
            })
          )
          this.recordConfig(entry, res.configOptions)
          this.log('config-set', entry.conversationId, { configId, value })
        } catch (err) {
          // surfaced: kept as `failure`, logged as config-unapplied and warned in chat for plan mode
          failure = errorMessage(err)
        }
      }
      if (failure === null) continue
      this.log('config-unapplied', entry.conversationId, { configId, value, reason: failure })
      if (configId === 'mode' && value === 'plan' && !entry.planWarned) {
        entry.planWarned = true
        this.emit(entry, {
          type: 'agent:warning',
          message: `${this.name} couldn't switch to its plan mode (${failure}), so it may act instead of planning. Switch the composer back to Default to approve each step.`
        })
      }
    }
  }

  /**
   * A selected model this session doesn't advertise (retired, or another
   * account's) would fail the first prompt. Fall back to the agent's default,
   * keeping the brand, and say so once.
   */
  private recoverStaleModel(entry: AcpEntry<P>): void {
    const models = this.profile.offeredModels(entry.config)
    if (!entry.model || !models?.length || models.includes(entry.model)) return
    // The catalog's default, else the session's own, else `auto`, else the first.
    const preferred = [this.deps.defaultModel?.(), entry.config.currentModel, 'auto']
    const fallback = preferred.find((m) => m && models.includes(m)) ?? models[0]
    this.log('model-unavailable', entry.conversationId, { model: entry.model, fallback })
    const stale = entry.model
    entry.model = fallback
    if (entry.modelWarned) return
    entry.modelWarned = true
    this.emit(entry, {
      type: 'agent:warning',
      message: `${this.name} no longer offers the model "${stale}", so this chat uses "${fallback}" instead. Pick another ${this.name} model in the agent selector to change it.`
    })
  }

  private onUpdate(entry: AcpEntry<P>, link: AcpLink<P>, params: SessionNotification): void {
    const { update } = params
    // Replayed transcript is already in chat.db. Drop it before normalization.
    if (this.profile.isReplay?.(update)) {
      link.replayDropped++
      return
    }
    if (
      link.loading &&
      (TRANSCRIPT_UPDATES.has(update.sessionUpdate) ||
        update.sessionUpdate === 'available_commands_update')
    ) {
      // A replayed command list must not resurrect a stale menu; the agent
      // re-advertises live after load.
      link.replayDropped++
      return
    }
    bump(link.updateKinds, update.sessionUpdate)
    if (update.sessionUpdate === 'config_option_update') {
      const hadModels = entry.config.choices.has('model')
      this.recordConfig(entry, update.configOptions)
      // A model list that arrived late (WS28-1): the selection can apply now.
      if (!hadModels && entry.config.choices.has('model') && entry.link === link) {
        void this.applyConfig(entry, link)
      }
    } else if (update.sessionUpdate === 'current_mode_update') {
      entry.config.values.set('mode', update.currentModeId)
    }
    // Anything the agent shows after a declined request means it carried on.
    const declined = entry.turn?.declined
    if (
      declined &&
      ((update.sessionUpdate === 'agent_message_chunk' &&
        update.content.type === 'text' &&
        update.content.text.trim()) ||
        (update.sessionUpdate === 'tool_call' && update.toolCallId !== declined.toolCallId))
    ) {
      entry.turn!.declined = null
    }
    // A `session_info_update` of kind `turn_end` is informational: only the
    // `session/prompt` response settles a turn.
    // Transcript outside a turn has no bubble to land in; titles, usage and
    // config changes may arrive between turns.
    if (
      entry.turn &&
      update.sessionUpdate === 'agent_message_chunk' &&
      this.catchFailure(entry.turn, update)
    ) {
      this.deps.onUpdate?.(entry.conversationId, update)
      return
    }
    // A preserved background call's late updates arrive with no turn active
    // (WS31-13/12): admit them past the transcript gate so its progress and
    // terminal merge instead of vanishing until the next prompt.
    const lateCallId =
      update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update'
        ? update.toolCallId
        : undefined
    const knownCall = lateCallId ? entry.events.tools.get(lateCallId) : undefined
    const lateBackground = !!knownCall && isLiveBackgroundCall(knownCall)
    if (entry.turn || lateBackground || !TRANSCRIPT_UPDATES.has(update.sessionUpdate)) {
      const resolveMcpResult = this.deps.resolveMcpResult
      const mcpServers = this.attachedMcpServerNames(entry.link?.mcp ?? null)
      const ctx = {
        cwd: entry.cwd,
        dialect: this.profile.dialect,
        ...(mcpServers && { mcpServers }),
        ...(resolveMcpResult && {
          resolveMcpResult: (
            serverName: string,
            toolName: string,
            input: Record<string, unknown>
          ) => resolveMcpResult(entry.conversationId, serverName, toolName, input)
        })
      }
      const emitted = normalizeAcpUpdate(update, entry.events, ctx)
      for (const event of emitted) {
        this.emit(entry, event)
        this.raiseTurnQuestion(entry, event)
      }
      if (lateBackground && knownCall && !entry.turn) {
        if (knownCall.backgroundTaskId) {
          this.emitIdleCompletion(
            entry,
            knownCall.callId,
            knownCall.backgroundLabel ?? knownCall.title,
            emitted
          )
        }
        if (knownCall.settled) {
          entry.events.tools.delete(knownCall.callId)
          if (!this.hasLiveBackgroundCalls(entry)) {
            entry.idle.reset()
          }
        }
      }
    }
    this.deps.onUpdate?.(entry.conversationId, update)
  }

  /**
   * Close a link on purpose (stop, idle reap, stall recycle, failed connect)
   * and reap its child in the background.
   */
  /**
   * Idle completion surfacing (WS31-12): a stamped background run finished
   * while no turn was active. Muse pushes the terminal update over ACP but
   * no completion prose (live capture: post-prompt frames are tool updates
   * only), so Kleron says it itself — one explicit `agent:background-complete`
   * event, which the renderer appends directly as a completed, frozen bubble
   * without opening a streaming turn or running post-turn heuristics.
   * Factual synthesis only: the run's own label and result text, no prompt
   * is ever sent to the agent, so nothing can double-answer. Lines for
   * unstamped background calls are left to their launching cards (WS31-13).
   */
  private emitIdleCompletion(
    entry: AcpEntry<P>,
    callId: string,
    label: string | undefined,
    emitted: AcpEvent[]
  ): void {
    const result = emitted.find((e) => e.type === 'agent:tool-result' && e.callId === callId)
    if (!result || result.type !== 'agent:tool-result') return
    const name = label ?? 'Background work'
    const content = result.content ?? ''
    const line = result.isError
      ? `${name} failed${content ? `: ${content}` : '.'}`
      : `${name} finished${content ? `: ${content}` : '.'}`
    // The call id rides along so the row this becomes is one per run: both
    // main and the phone name it `bg-<terminal>-<callId>` (R1-10), and two runs
    // can settle in the same millisecond.
    this.emit(entry, { type: 'agent:background-complete', callId, content: line, message: line })
  }

  /** Whether any preserved background call is still unsettled on this session. */
  private hasLiveBackgroundCalls(entry: AcpEntry<P>): boolean {
    for (const call of entry.events.tools.values()) {
      if (isLiveBackgroundCall(call)) return true
    }
    return false
  }

  /** Flush any held stderr repeat counts before a link/conversation disappears (WS31-2). */
  private flushStderrRepeats(entry: AcpEntry<P>): void {
    for (const { key, repeats } of entry.stderrCollapse.flush()) {
      this.log('stderr', entry.conversationId, { line: key, repeats, flushed: true })
    }
  }

  /** Close preserved background cards as abandoned (WS31-13): the work died with the link. */
  private abandonBackgroundCalls(entry: AcpEntry<P>): void {
    const ctx = { cwd: entry.cwd, dialect: this.profile.dialect }
    for (const event of abandonAcpBackgroundCalls(entry.events, ctx)) this.emit(entry, event)
  }

  private closeLink(entry: AcpEntry<P>, link: AcpLink<P>, reason: string): void {
    link.closing = true
    if (entry.link === link) entry.link = null
    this.abandonBackgroundCalls(entry)
    this.releaseMcp(link)
    link.conn.close()
    this.track(
      link.proc.terminate().then((exit) => {
        this.log('reaped', entry.conversationId, { reason, ...exit })
      })
    )
  }

  /** Kill and forget every client terminal the entry owns, in the background. */
  private reapTerminals(entry: AcpEntry<P>): void {
    if (entry.client?.terminalCount) this.track(entry.client.releaseAll())
  }

  /** Background work `whenIdle()` waits for. */
  private track(reap: Promise<unknown>): void {
    this.reaping.add(reap)
    void reap.finally(() => this.reaping.delete(reap))
  }

  private onLinkDown(entry: AcpEntry<P>, link: AcpLink<P>, exit: AcpExit | null): void {
    if (entry.link === link) entry.link = null
    this.flushStderrRepeats(entry)
    this.log('link-down', entry.conversationId, {
      expected: link.closing,
      code: exit?.code,
      signal: exit?.signal,
      replayDropped: link.replayDropped,
      updates: Object.fromEntries(link.updateKinds),
      vendor: Object.fromEntries(link.vendorNotifications)
    })
    this.reapTerminals(entry)
    // Nobody is left to read a reply; free the slot and drop the cards. The
    // endpoint goes too, with any Kleron interaction still waiting on it.
    entry.permissions.cancelAll('link-down')
    this.abandonBackgroundCalls(entry)
    this.releaseMcp(link)
    this.deps.onProcessExit?.(entry.conversationId)
    if (link.closing) return
    // The transport died without us asking. Make sure the child is gone too.
    void link.proc.terminate()
    const turn = entry.turn
    const oom = exit?.oom?.oomKilled ? exit.oom : undefined
    if (oom) {
      recordAgentOom({
        role: this.profile.logTag,
        conversationId: entry.conversationId,
        unitName: oom.unitName,
        memoryLimitBytes: oom.memoryLimitBytes,
        memoryPeakBytes: oom.memoryPeakBytes
      })
      this.log('oom-kill', entry.conversationId, {
        unitName: oom.unitName,
        memoryLimitBytes: oom.memoryLimitBytes,
        memoryPeakBytes: oom.memoryPeakBytes
      })
      if (turn && !turn.settled) {
        this.finishTurn(entry, turn)
        entry.dead = true
      }
      this.emit(entry, {
        type: 'agent:error',
        message: formatAgentOomMessage(entry.agentLabel, oom.memoryLimitBytes, oom.memoryPeakBytes),
        errorCode: 'oom-kill',
        oom: {
          memoryLimitBytes: oom.memoryLimitBytes,
          ...(oom.memoryPeakBytes !== undefined && { memoryPeakBytes: oom.memoryPeakBytes })
        }
      })
      return
    }
    if (!turn || turn.settled) {
      // Idle when it died: the next send re-spawns and loads, like an idle reap.
      return
    }
    this.finishTurn(entry, turn)
    entry.dead = true
    this.emit(entry, {
      type: 'agent:error',
      message: this.profile.describeExit(exit, link.proc.stderrTail(), link.proc)
    })
  }

  // ── Turns ──────────────────────────────────────────────────────────────────

  private async runTurn(entry: AcpEntry<P>, turn: AcpTurn, prompt: ContentBlock[]): Promise<void> {
    let link: AcpLink<P>
    try {
      link = await this.ensureLink(entry)
    } catch (err) {
      // surfaced: emitted to the chat as an agent:error event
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
    if (entry.sessionId && this.deps.onTurnStart) {
      const cleanup = this.deps.onTurnStart({
        conversationId: entry.conversationId,
        sessionId: entry.sessionId,
        cwd: entry.cwd,
        cancel: (warning: string) => {
          if (turn.settled || turn.cancelRequested) return
          turn.stallMessage = warning
          void this.cancelTurn(entry, turn)
        }
      })
      if (typeof cleanup === 'function') turn.turnCleanup = cleanup
    }
    this.armWatchdog(entry, turn, link)
    // A mode the renderer pushed just before this send lands first. The
    // watchdog is already armed, so an agent that never answers can't hang it.
    await entry.configApplied
    if (turn.settled) return
    if (turn.cancelRequested) {
      this.settleTurn(entry, turn, 'interrupted')
      return
    }
    const blocks = this.withModeSteer(entry, link, prompt)
    try {
      const res = await this.request(link, () =>
        link.conn.agent.request('session/prompt', { sessionId: entry.sessionId!, prompt: blocks })
      )
      this.emitPromptUsage(entry, res)
      const failure =
        turn.failureText !== null
          ? this.profile.turnFailure?.describe(turn.failureText, link.proc)
          : undefined
      if (failure) this.log('turn-failed', entry.conversationId, { inBand: true })
      this.settleTurn(
        entry,
        turn,
        res.stopReason === 'cancelled' ? 'interrupted' : '',
        failure ?? this.declinedNotice(turn, res)
      )
    } catch (err) {
      // A dropped transport is onLinkDown's to report.
      if (turn.settled || link.down) return
      const message = `${this.name} couldn't complete this turn: ${errorMessage(err)}`
      this.settleTurn(entry, turn, '', message)
    }
  }

  /**
   * A native question the agent ends its turn on (agy's `ask_question`, which
   * the dialect names `AskUserQuestion`): show Kleron's question card. The
   * renderer sends the answers as the next prompt, which completes the call.
   * A gated run (a handler or tool gate answers it) has no window to show it.
   */
  private raiseTurnQuestion(entry: AcpEntry<P>, event: AcpEvent): void {
    const raise = this.deps.raiseTurnQuestion
    if (!raise || entry.gated) return
    if (event.type !== 'agent:tool-use' || event.toolName !== 'AskUserQuestion') return
    const questions = (event.toolInput as Record<string, unknown> | undefined)?.questions
    if (!Array.isArray(questions) || questions.length === 0) return
    this.dropTurnQuestion(entry)
    const controller = new AbortController()
    const shown = raise({
      conversationId: entry.conversationId,
      emit: (partial) => this.emit(entry, partial),
      request: {
        toolName: 'AskUserQuestion',
        toolInput: { questions },
        ...(event.callId && { toolUseId: event.callId }),
        message: 'Question from agent'
      },
      signal: controller.signal
    })
    if (shown) entry.turnQuestion = controller
    else this.log('turnQuestion', entry.conversationId, { status: 'busy', callId: event.callId })
  }

  private dropTurnQuestion(entry: AcpEntry<P>): void {
    entry.turnQuestion?.abort()
    entry.turnQuestion = null
  }

  /**
   * Lead the prompt with the experience-mode steer when this agent session
   * hasn't seen it yet. Only with Kleron's tools attached, since the steer
   * names them.
   */
  private withModeSteer(
    entry: AcpEntry<P>,
    link: AcpLink<P>,
    prompt: ContentBlock[]
  ): ContentBlock[] {
    if (!link.mcp) return prompt
    const steer = this.deps.modeSteer?.(entry.cwd, entry.conversationId, entry.projectRoot)
    if (!steer || steer === entry.modeSteerSent) return prompt
    entry.modeSteerSent = steer
    return [{ type: 'text', text: `<kleron-context>\n${steer}\n</kleron-context>` }, ...prompt]
  }

  /**
   * `session/cancel`, then wait for the prompt to settle. A child that ignores
   * the cancel is wedged: settle locally and recycle it, so the next send gets
   * a fresh process that loads the same session.
   */
  private async cancelTurn(entry: AcpEntry<P>, turn: AcpTurn): Promise<void> {
    if (turn.settled || turn.cancelRequested) return turn.done
    turn.cancelRequested = true
    const link = entry.link
    if (!link || !entry.sessionId) return turn.done // runTurn checks the flag once connected
    void link.conn.agent.notify('session/cancel', { sessionId: entry.sessionId }).catch(() => {
      // the agent transport may already be down; cancel is advisory
    })
    // ACP: a cancelled turn's pending permission requests are answered `cancelled`.
    entry.permissions.cancelAll('interrupted')
    // Kiro neither kills nor releases its terminals on cancel, and leaves
    // `wait_for_exit` pending. Killing them settles those waits.
    if (entry.client) this.track(entry.client.killAll())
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

  private armWatchdog(entry: AcpEntry<P>, turn: AcpTurn, link: AcpLink<P>): void {
    const timeoutMs = this.deps.turnTimeoutMs()
    turn.stall = initialStallState(Date.now())
    turn.inboundSeen = link.inbound
    const tickMs = this.deps.watchdogTickMs ?? Math.min(5000, Math.max(50, timeoutMs / 4))
    turn.watchdog = setInterval(() => {
      if (turn.settled || turn.cancelRequested) return
      const suspendOnTools = this.deps.suspendTimeoutDuringTools?.() === true
      const activeTools = suspendOnTools ? this.activeToolCount(entry) : 0
      const externalActive =
        suspendOnTools &&
        activeTools === 0 &&
        this.deps.activeWorkCheck?.({
          conversationId: entry.conversationId,
          sessionId: entry.sessionId,
          cwd: entry.cwd
        }) === true
      const pendingStep =
        link.clientRequestsInFlight > 0
          ? { status: 'client-request', fingerprint: String(link.clientRequestsInFlight) }
          : activeTools > 0
            ? { status: 'active-tool', fingerprint: String(activeTools) }
            : externalActive
              ? { status: 'active-background-task', fingerprint: '1' }
              : null
      const plan = planStallResponse(
        {
          now: Date.now(),
          consumed: link.inbound - turn.inboundSeen,
          remaining: 0,
          // Kleron answering a request, an in-progress tool call, or a growing
          // background task log is live work: never treat it as a stall.
          pendingStep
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
        `${this.name} made no progress for ${seconds}s, so Kleron cancelled the turn. ` +
        `Send your message again, or raise ${this.profile.turnTimeoutSetting} if this task needs longer.`
      void this.cancelTurn(entry, turn)
    }, tickMs)
    turn.watchdog.unref?.()
  }

  /** Unsettled foreground tool calls (running shell commands, subagents, etc.) in the current turn. */
  private activeToolCount(entry: AcpEntry<P>): number {
    let count = 0
    for (const call of entry.events.tools.values()) {
      // Preserved background calls live across turns and must not permanently
      // disable the stall watchdog on subsequent turns.
      if (call.background) continue
      if (!call.settled && call.status !== 'completed' && call.status !== 'failed') {
        count++
      }
    }
    return count
  }

  /** Mark a turn settled without emitting anything. Returns false if it already was. */
  private finishTurn(entry: AcpEntry<P>, turn: AcpTurn): boolean {
    if (turn.settled) return false
    turn.settled = true
    // Drop this turn's calls except preserved background work (WS31-13):
    // a live background call keeps its launching card pending across turns.
    for (const call of [...entry.events.tools.values()]) {
      if (!isLiveBackgroundCall(call)) entry.events.tools.delete(call.callId)
    }
    entry.permissions.cancelAll('turn-end')
    entry.client?.endTurn()
    this.reapTerminals(entry)
    if (turn.watchdog) clearInterval(turn.watchdog)
    turn.watchdog = null
    turn.turnCleanup?.()
    turn.turnCleanup = null
    if (entry.turn === turn) entry.turn = null
    turn.resolveDone()
    return true
  }

  /** Close a turn with exactly one `turn:end`, preceded by a warning card if any. */
  private settleTurn(
    entry: AcpEntry<P>,
    turn: AcpTurn,
    message: '' | 'interrupted',
    warning?: string
  ): void {
    if (turn.settled) return
    // Close any tool card the agent left open (background calls preserved, WS31-13).
    const ctx = { cwd: entry.cwd, dialect: this.profile.dialect }
    for (const event of settleAcpTurn(entry.events, ctx)) this.emit(entry, event)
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
    entry.idle.reset()
  }

  /**
   * The profile's in-band failure (agy's `⚠ agent executor error:` reply): a
   * turn whose reply opens with it is a failed turn, so its text becomes the
   * settle card instead of prose. Later chunks of the same reply join it.
   * True when the chunk was taken.
   */
  private catchFailure(turn: AcpTurn, update: SessionNotification['update']): boolean {
    if (!this.profile.turnFailure) return false
    if (update.sessionUpdate !== 'agent_message_chunk' || update.content.type !== 'text') {
      return false
    }
    const { text } = update.content
    if (turn.failureText !== null) {
      turn.failureText += text
      return true
    }
    if (turn.sawProse || !text.trim()) {
      turn.sawProse ||= !!text.trim()
      return false
    }
    turn.sawProse = true
    if (!this.profile.turnFailure?.matches(text)) return false
    turn.failureText = text
    return true
  }

  /** The card for a turn the agent ended because a request was declined (`rejectionEndsTurn`). */
  private declinedNotice(turn: AcpTurn, res: PromptResponse): string | undefined {
    if (!this.profile.rejectionEndsTurn || !turn.declined || res.stopReason !== 'end_turn') return
    if (turn.declined.policyDenied) {
      return (
        `${turn.declined.label} was blocked by Kleron's workspace policy, so ${this.name} ended its turn. ` +
        'Pin the file in chat, copy it into the workspace, or send a message to continue.'
      )
    }
    return (
      `${turn.declined.label} was declined, so ${this.name} ended its turn. ` +
      'Send a message to tell it what to do instead.'
    )
  }

  /** The prompt response's token usage (agy reports it; Kiro bills in `_meta.kiro` instead). */
  private emitPromptUsage(entry: AcpEntry<P>, res: PromptResponse): void {
    const usage = res.usage
    if (!usage) return
    this.emit(entry, {
      type: 'agent:usage',
      message: 'usage snapshot',
      usageSource: this.profile.dialect.usageSource,
      turnInputTokens: usage.inputTokens,
      turnOutputTokens: usage.outputTokens,
      ...(usage.cachedReadTokens != null && { turnCacheReadTokens: usage.cachedReadTokens }),
      ...(usage.cachedWriteTokens != null && { turnCacheCreateTokens: usage.cachedWriteTokens })
    })
  }

  // ── Idle reap ──────────────────────────────────────────────────────────────

  /** Reaps the process (not the session) after the idle timeout; the next send respawns. */
  private idleTimerFor(conversationId: string): IdleTimer {
    const current = (): AcpEntry<P> | undefined => this.sessions.get(conversationId)
    return this.sessions.idleTimer(conversationId, {
      timeoutMs: () => this.deps.idleTimeoutMs(),
      busy: () => {
        const entry = current()
        return (
          !!entry?.turn ||
          (entry?.link?.clientRequestsInFlight ?? 0) > 0 ||
          (entry ? this.hasLiveBackgroundCalls(entry) : false)
        )
      },
      onExpire: () => {
        const entry = current()
        const link = entry?.link
        if (!entry || !link) return
        this.log('idle-reap', conversationId, { idleTimeoutMs: this.deps.idleTimeoutMs() })
        this.closeLink(entry, link, 'idle')
      }
    })
  }

  private emit(entry: AcpEntry<P>, partial: Omit<StreamEvent, 'agentId' | 'timestamp'>): void {
    this.deps.emit({
      ...partial,
      agentId: entry.terminalId,
      agentLabel: partial.agentLabel ?? entry.agentLabel,
      timestamp: Date.now()
    })
  }
}
