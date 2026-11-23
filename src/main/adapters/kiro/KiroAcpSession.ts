/**
 * KiroAcpSession: Kiro CLI chat over ACP, one `kiro-cli acp` process per
 * Kleron conversation (spec `kiro-cli-acp-integration`, "Runtime shape").
 *
 * The official ACP SDK owns framing, request ids and validation. This class
 * owns the process lifecycle around it:
 *
 * - **start** spawns, initializes (V3 gate), then forks the resume id
 *   (`session/fork`, when asked and the agent advertises it), `session/load`s
 *   it, or opens a `session/new`, and reports the Kiro session id via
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
 * - **permissions** go through `permissions.ts` (policy pre-check, then the
 *   shared permission card). Kleron's permission mode maps onto Kiro's
 *   `autopilot` and `mode` config options, re-applied after every new/load/fork.
 * - **Kleron MCP** (WS28-8): each process gets its own conversation-scoped
 *   endpoint, declared as an HTTP `mcpServers` entry on its `session/new`,
 *   `session/load`, or `session/fork` (Kiro doesn't persist client-supplied
 *   servers), and released by token when that process goes (stop, idle reap,
 *   crash). Releasing by token means a late exit can never revoke the endpoint
 *   of the process that replaced it. Kiro has no client instruction surface, so
 *   the experience-mode steer rides ahead of the prompt, as it does for the
 *   per-turn CLIs.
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
  type JsonRpcId,
  type McpServer,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type SessionConfigOption,
  type SessionNotification,
  type Stream
} from '@agentclientprotocol/sdk'
import type { AgentImageBlock } from '../../../shared/agentImages'
import { kiroEffortValue } from '../../../shared/kiroCatalog'
import {
  modeSkipsHost,
  type ClaudePermissionMode,
  type PermissionDecision,
  type PermissionHandler,
  type ToolGate
} from '../../../shared/permissions'
import type { KleronToolProfile } from '../../../shared/familiar/types'
import type { StreamEvent } from '../../../shared/streamEvents'
import {
  initialCascadeStallState,
  planCascadeStallResponse,
  type CascadeStallState
} from '../antigravity/cascadeStallWatchdog'
import {
  createKiroEventState,
  kiroConfigOptions,
  normalizeKiroUpdate,
  settleKiroTurn,
  type KiroEventState
} from './events'
import { KiroClientTools, kiroShell } from './clientTools'
import { KiroApprovals, kiroAllowedRoots } from './executionPolicy'
import { KiroPermissions, kiroGateAllowed, kiroHandlerDecide, type KiroDecide } from './permissions'
import type { KiroExit, KiroProcess } from './kiroProcess'
import {
  kiroMeta,
  type KiroAgentCapabilitiesMeta,
  type KiroMcpStatusParams,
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

/** Kleron's composer modes, as they apply to Kiro. */
export type KiroPermissionMode = 'default' | 'auto' | 'plan'

/** Kiro's session config options, as last reported (`select` options only). */
interface KiroConfig {
  values: Map<string, string>
  choices: Map<string, string[]>
  /** The last non-plan `mode`, to return to when Kleron leaves Plan. */
  baseMode: string | undefined
}

/** What Kleron asks of a Kiro session: the composer's model, effort and mode. */
interface KiroWanted {
  mode: KiroPermissionMode
  model: string | undefined
  /** Kleron's effort level; mapped onto the model's advertised `effortLevel` values. */
  effort: string | undefined
}

/**
 * The config Kiro should run with. Model first, then effort, because effort
 * values are per model and the model's set response re-advertises them.
 * An effort the current model doesn't advertise is left out: Kiro would
 * accept it silently and ignore it.
 *
 * `autopilot` is on only in Auto: `off` adds Kiro's turn-level "Review
 * changes" step, and neither value skips per-tool approval (WS28-1 finding
 * 5), so Auto's no-card edits come from the renderer answering allow-once,
 * after Kleron's policy. Plan selects Kiro's `plan` mode; leaving it restores
 * the previous mode, and any other mode Kiro is in is left alone.
 */
function kiroConfigFor(wanted: KiroWanted, config: KiroConfig): Array<[string, string]> {
  const { mode } = wanted
  const out: Array<[string, string]> = []
  if (wanted.model) out.push(['model', wanted.model])
  const effort = kiroEffortValue(wanted.effort, config.choices.get('effortLevel') ?? [])
  if (effort) out.push(['effortLevel', effort])
  out.push(['autopilot', mode === 'auto' ? 'on' : 'off'])
  if (mode === 'plan') {
    out.push(['mode', 'plan'])
  } else if (config.values.get('mode') === 'plan') {
    const back = config.baseMode ?? config.choices.get('mode')?.find((v) => v !== 'plan')
    if (back) out.push(['mode', back])
  }
  return out
}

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
  /**
   * Issue the Kleron MCP endpoint for one process, or null when MCP is off.
   * Called once per spawn; the attachment is released when that process goes.
   */
  attachMcp?(opts: {
    conversationId: string
    terminalId: string
    agentLabel: string
    cwd: string
    /** The PM root the session's Kleron tools are bound to; unset → the open project. */
    projectRoot?: string
    /** The Kleron tool set to expose (WS31-10); unset → the chat's. */
    toolProfile?: KleronToolProfile
  }): Promise<KiroMcpAttachment | null>
  /** The session's steer (`sessionSteer` in the app): the experience mode's, and the squad's. */
  modeSteer?(cwd: string, conversationId: string): string | null
  /** Extra workspace roots, sent as `additionalDirectories` when non-empty. */
  additionalDirectories?(conversationId: string): string[]
  /** Every live update, after it is normalized. Replay never reaches it. */
  onUpdate?(conversationId: string, update: SessionNotification['update']): void
  /** Every config Kiro reports (new/load/set responses, `config_option_update`): the catalog cache. */
  onConfigOptions?(options: readonly SessionConfigOption[]): void
  /** Kiro's default model per the catalog, for a selection Kiro no longer advertises. */
  defaultModel?(): string | undefined
  /**
   * Claim the conversation's blocking-interaction slot, show the card and
   * await the user (`requestKleronDecision` in the app). Without it every
   * request that passes Kleron's policy is rejected once.
   */
  requestDecision?: KiroDecide
  /** `chat.allowAutoPermission` (WS24-9). False turns a requested Auto into Default. */
  allowAutoPermission?(): boolean
  /** A conversation's child process is gone, for any reason (its terminals are already reaped). */
  onProcessExit?(conversationId: string): void
  /** A conversation's session was stopped for good (WS28-8 revokes its MCP bridge). */
  onSessionEnd?(conversationId: string): void
  log?(event: string, conversationId: string, meta?: Record<string, unknown>): void
  /** Test overrides. */
  watchdogTickMs?: number
  cancelGraceMs?: number
}

/** A live Kleron MCP endpoint, as Kiro is told about it. */
export interface KiroMcpAttachment {
  server: McpServer
  /** Revoke the endpoint. Idempotent. */
  release(): void
}

export interface KiroStartOpts {
  conversationId: string
  cwd: string
  model?: string
  /** Kleron's effort level, applied only where the model advertises it. */
  effort?: string
  resumeSessionId?: string
  /**
   * With `resumeSessionId`: fork that session instead of continuing it. The new
   * session gets the history under a new id; the original is left as it was
   * (Continue in chat, spec-familiar §13 Q6). Claude and Kiro only.
   */
  forkSession?: boolean
  agentLabel?: string
  /** Binds the session's Kleron tools to this PM root (WS31-5); unset → the open project. */
  projectRoot?: string
  /** Answers every `session/request_permission` main-side instead of the card (WS31-8). */
  permissionHandler?: PermissionHandler
  /**
   * Decides every `session/request_permission` first (a Familiar run, WS31-9),
   * ahead of the Kleron MCP auto-allow. What it allows is allowed once, with
   * no card, unless a `permissionHandler` also has a say.
   */
  toolGate?: ToolGate
  /** The Kleron tool set the session's MCP endpoint exposes (WS31-10). */
  toolProfile?: KleronToolProfile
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
  /** This process's Kleron MCP endpoint; null once released. */
  mcp: KiroMcpAttachment | null
  /** Kleron's server status, as `_kiro/mcp/status` last reported it. */
  mcpStatus: string | undefined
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
  projectRoot: string | undefined
  toolProfile: KleronToolProfile | undefined
  model: string | undefined
  effort: string | undefined
  agentLabel: string
  /** The resume anchor: the live Kiro session id, kept across re-spawns. */
  sessionId: string | undefined
  /**
   * One-shot: fork `sessionId` on the next open instead of loading it.
   * Cleared once that open finishes, so a later re-spawn loads the new id.
   */
  forkPending: boolean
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
  /** `session/request_permission` correlation, policy pre-check and pending cards. */
  permissions: KiroPermissions
  /** A permission handler or tool gate answers this session, so no mode may skip it. */
  gated: boolean
  permissionMode: KiroPermissionMode
  config: KiroConfig
  /** Settles once queued `session/set_config_option` calls are done. A turn waits on it. */
  configApplied: Promise<void>
  /** A plan-mode failure has been reported this session. */
  planWarned: boolean
  /** The stale-model fallback has been reported this session. */
  modelWarned: boolean
  /** A Kleron MCP connection failure has been reported this session. */
  mcpWarned: boolean
  /** The mode steer this Kiro session last saw; reset when a new session starts. */
  modeSteerSent: string | undefined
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
    const { conversationId, permissionHandler: handler, toolGate } = opts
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
    const permissions = new KiroPermissions({
      conversationId,
      roots: () => entry.roots,
      sessionId: () => entry.sessionId,
      cwd: () => entry.cwd,
      events: () => entry.events,
      emit: (partial) => this.emit(entry, partial),
      decide: handler
        ? kiroHandlerDecide(handler)
        : toolGate
          ? kiroGateAllowed
          : this.deps.requestDecision,
      // Kleron's own MCP calls skip the card, but a handler sees every call.
      kleronMcpServer: () => (handler ? undefined : entry.link?.mcp?.server.name),
      toolGate,
      log: (event, meta) => this.log(event, conversationId, meta)
    })
    const entry: KiroEntry = {
      conversationId,
      terminalId: `stream:${conversationId}`,
      cwd,
      projectRoot: opts.projectRoot,
      toolProfile: opts.toolProfile,
      model: opts.model?.trim() || undefined,
      effort: opts.effort?.trim() || undefined,
      agentLabel: opts.agentLabel ?? 'Kiro',
      sessionId: opts.resumeSessionId,
      forkPending: !!(opts.forkSession && opts.resumeSessionId),
      link: null,
      spawning: null,
      connecting: null,
      turn: null,
      events: createKiroEventState(),
      roots: kiroAllowedRoots(cwd),
      approvals,
      tools,
      permissions,
      gated: !!handler || !!toolGate,
      // The renderer pushes the real mode right after start; until then, ask.
      permissionMode: 'default',
      config: { values: new Map(), choices: new Map(), baseMode: undefined },
      configApplied: Promise.resolve(),
      planWarned: false,
      modelWarned: false,
      mcpWarned: false,
      modeSteerSent: undefined,
      dead: false,
      startedEmitted: false,
      idleTimer: null,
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

  /**
   * Map the composer's mode onto Kiro (see {@link kiroConfigFor}). Applied now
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
   * A live Kiro card is a broker interaction, answered before the facade is
   * reached. What lands here is a dismissed policy card (Kiro already has its
   * `reject_once`) or a reply for a request already settled: both are no-ops.
   */
  respondToPermission(conversationId: string, decision: PermissionDecision): boolean {
    this.log('permission-stale', conversationId, {
      requestId: decision.requestId,
      policyCard: KiroPermissions.isPolicyCard(decision.requestId)
    })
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
    entry.permissions.cancelAll('stop')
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
      updateKinds: new Map(),
      mcp: null,
      mcpStatus: undefined
    }

    // Every handler is registered before `initialize` goes out.
    const { tools } = entry
    const handle = <T>(answer: () => T | Promise<T>): Promise<T> =>
      this.trackClientRequest(link, async () => answer())
    const app = client({ name: 'kleron' })
      .onNotification('session/update', ({ params }) => this.onUpdate(entry, link, params))
      .onRequest('session/request_permission', ({ params, requestId }) =>
        handle(() => this.answerPermission(entry, params, requestId))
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

      link.mcp = await this.attachMcp(entry)
      // Went down while the endpoint was issued: onLinkDown/closeLink missed it.
      if (link.closing || link.down) this.releaseMcp(link)
      const mcpServers = link.mcp ? [link.mcp.server] : []
      const extraDirs = this.deps.additionalDirectories?.(conversationId) ?? []
      // The roots Kiro is told about are exactly the roots Kleron allows.
      entry.roots = kiroAllowedRoots(entry.cwd, extraDirs)
      const common = {
        cwd: entry.cwd,
        mcpServers,
        ...(extraDirs.length ? { additionalDirectories: extraDirs } : {})
      }

      let sessionId: string | undefined
      // Kiro answers `session/load` of an id it doesn't have with an empty session.
      let loadedEmpty = false
      const resumeId = entry.sessionId
      // A one-shot fork never loads the original: that would continue it.
      if (entry.forkPending && resumeId) {
        if (init.agentCapabilities?.sessionCapabilities?.fork) {
          try {
            const forked = await this.request(link, () =>
              link.conn.agent.request('session/fork', { ...common, sessionId: resumeId })
            )
            this.recordConfig(entry, forked?.configOptions)
            sessionId = forked.sessionId
            this.log('session-fork', conversationId, {})
          } catch (err) {
            if (link.down) throw err
            this.log('session-fork-failed', conversationId, { error: errorMessage(err) })
          }
        }
      } else if (resumeId && init.agentCapabilities?.loadSession) {
        link.loading = true
        try {
          const loaded = await this.request(link, () =>
            link.conn.agent.request('session/load', { ...common, sessionId: resumeId })
          )
          this.recordConfig(entry, loaded?.configOptions)
          this.log('session-load', conversationId, { replayDropped: link.replayDropped })
          // Nothing replayed means nothing restored: open a new session, so the
          // id changes and a caller holding fallback context (a Familiar
          // reply) sends it. There was no history to lose, so no warning.
          if (link.replayDropped > 0) sessionId = resumeId
          else loadedEmpty = true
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
          // Initial values only: syncConfig validates both against what this
          // session advertises before the first prompt (Kiro accepts unknown
          // ones silently and fails the prompt later).
          ...(entry.model ? { modelId: entry.model } : {}),
          ...(entry.effort ? { effortLevel: entry.effort } : {})
        }
        const created = await this.request(link, () =>
          link.conn.agent.request('session/new', { ...common, _meta: { kiro: meta } })
        )
        sessionId = created.sessionId
        // A fresh Kiro session has never seen the mode steer.
        entry.modeSteerSent = undefined
        this.recordConfig(entry, created.configOptions)
        this.log('session-new', conversationId, { resumeRequested: !!resumeId })
        if (entry.forkPending && resumeId) {
          this.emit(entry, {
            type: 'agent:warning',
            message:
              "Kiro couldn't fork the Familiar run's session, so this chat starts a new Kiro session without that context."
          })
        } else if (resumeId && !loadedEmpty) {
          this.emit(entry, {
            type: 'agent:warning',
            message:
              "Kiro couldn't restore this chat's previous session, so it continues in a new Kiro session without that context."
          })
        }
      }
      if (entry.dead) throw new KiroLinkError('The Kiro session was stopped while it was starting.')
      entry.sessionId = sessionId
      entry.forkPending = false
      entry.link = link
      entry.spawning = null
      // A fresh process starts from Kiro's defaults (`autopilot: on`). The
      // next turn waits for this, under its stall watchdog.
      void this.applyConfig(entry, link)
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
          if (m.method === '_kiro/mcp/status') {
            this.onMcpStatus(entry, link, (msg as { params?: KiroMcpStatusParams }).params)
          }
        }
        controller.enqueue(msg)
      }
    })
    return { readable: stream.readable.pipeThrough(tap), writable: stream.writable }
  }

  /** Issue this process's Kleron MCP endpoint. Best-effort: a failure never blocks the chat. */
  private async attachMcp(entry: KiroEntry): Promise<KiroMcpAttachment | null> {
    try {
      return (
        (await this.deps.attachMcp?.({
          conversationId: entry.conversationId,
          terminalId: entry.terminalId,
          agentLabel: entry.agentLabel,
          cwd: entry.cwd,
          projectRoot: entry.projectRoot,
          toolProfile: entry.toolProfile
        })) ?? null
      )
    } catch (err) {
      this.log('mcp-attach-failed', entry.conversationId, { error: errorMessage(err) })
      return null
    }
  }

  private releaseMcp(link: KiroLink): void {
    const mcp = link.mcp
    link.mcp = null
    mcp?.release()
  }

  /**
   * Log Kleron's server status as Kiro reports it, and raise one warning per
   * session if Kiro can't reach it. The chat itself carries on without it.
   */
  private onMcpStatus(
    entry: KiroEntry,
    link: KiroLink,
    params: KiroMcpStatusParams | undefined
  ): void {
    const name = link.mcp?.server.name
    const server = name ? params?.servers?.find((s) => s?.name === name) : undefined
    if (!server?.status || server.status === link.mcpStatus) return
    link.mcpStatus = server.status
    // The error can quote the endpoint URL, and that carries the session token.
    const error = server.errorMessage?.replace(/\bhttps?:\/\/\S+/g, '<url>')
    this.log('mcp-status', entry.conversationId, {
      status: server.status,
      ...(Array.isArray(server.tools) ? { tools: server.tools.length } : {}),
      ...(error ? { error } : {})
    })
    if (server.status !== 'failed' || entry.mcpWarned) return
    entry.mcpWarned = true
    this.emit(entry, {
      type: 'agent:warning',
      message:
        `Kiro couldn't connect to Kleron's tools${error ? ` (${error})` : ''}, so this chat ` +
        "can't use Kleron's questions, task list, kanban, wiki or preview tools. " +
        'Stop the session and send again to reconnect. If it keeps failing, check Settings → Agent Bridge (MCP).'
    })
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
    params: RequestPermissionRequest,
    rpcId: JsonRpcId
  ): Promise<RequestPermissionResponse> {
    const response = await entry.permissions.answer(params, rpcId)
    // Recorded before the reply goes out: Kiro's `terminal/create` follows it.
    entry.approvals.record(params, response)
    return response
  }

  private kleronMode(mode: ClaudePermissionMode): KiroPermissionMode {
    if (mode === 'plan') return 'plan'
    if (mode === 'acceptEdits' || mode === 'bypassPermissions') {
      return this.deps.allowAutoPermission?.() === false ? 'default' : 'auto'
    }
    return 'default'
  }

  /** Note Kiro's reported config (new/load/set responses, `config_option_update`). */
  private recordConfig(
    entry: KiroEntry,
    options: readonly SessionConfigOption[] | null | undefined
  ): void {
    if (options?.length) this.deps.onConfigOptions?.(options)
    for (const option of kiroConfigOptions(options ?? [])) {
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

  /** Queue a sync of Kiro's config to the entry's mode. Never rejects. */
  private applyConfig(entry: KiroEntry, link: KiroLink): Promise<void> {
    entry.configApplied = entry.configApplied
      .then(() => this.syncConfig(entry, link))
      .catch((err) => this.log('config-failed', entry.conversationId, { error: errorMessage(err) }))
    return entry.configApplied
  }

  /**
   * Send `session/set_config_option` for each value that differs from what
   * Kiro reported, and only for a value Kiro advertised (it accepts unknown
   * values silently). The wanted config is recomputed after every set, since
   * a model change re-advertises its effort values. A failure is logged; only
   * a missed Plan is worth a card, because Kiro would then act instead of
   * planning.
   */
  private async syncConfig(entry: KiroEntry, link: KiroLink): Promise<void> {
    this.recoverStaleModel(entry)
    const handled = new Set<string>()
    for (;;) {
      const wanted = { mode: entry.permissionMode, model: entry.model, effort: entry.effort }
      const next = kiroConfigFor(wanted, entry.config).find(([id]) => !handled.has(id))
      if (!next) return
      const [configId, value] = next
      handled.add(configId)
      if (link.down || entry.dead || entry.link !== link || !entry.sessionId) return
      if (entry.config.values.get(configId) === value) continue
      let failure: string | null = null
      if (!entry.config.choices.get(configId)?.includes(value)) {
        failure = 'not offered by this Kiro version'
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
          failure = errorMessage(err)
        }
      }
      if (failure === null) continue
      this.log('config-unapplied', entry.conversationId, { configId, value, reason: failure })
      if (configId === 'mode' && value === 'plan' && !entry.planWarned) {
        entry.planWarned = true
        this.emit(entry, {
          type: 'agent:warning',
          message: `Kiro couldn't switch to its plan mode (${failure}), so it may act instead of planning. Switch the composer back to Default to approve each step.`
        })
      }
    }
  }

  /**
   * A selected model this session doesn't advertise (retired, or another
   * account's) would fail the first prompt. Fall back to Kiro's default,
   * keeping the brand, and say so once.
   */
  private recoverStaleModel(entry: KiroEntry): void {
    const models = entry.config.choices.get('model')
    if (!entry.model || !models?.length || models.includes(entry.model)) return
    const preferred = this.deps.defaultModel?.()
    const fallback =
      (preferred && models.includes(preferred) ? preferred : undefined) ??
      (models.includes('auto') ? 'auto' : models[0])
    this.log('model-unavailable', entry.conversationId, { model: entry.model, fallback })
    const stale = entry.model
    entry.model = fallback
    if (entry.modelWarned) return
    entry.modelWarned = true
    this.emit(entry, {
      type: 'agent:warning',
      message: `Kiro no longer offers the model "${stale}", so this chat uses "${fallback}" instead. Pick another Kiro model in the agent selector to change it.`
    })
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
    this.releaseMcp(link)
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
    // Nobody is left to read a reply; free the slot and drop the cards. The
    // endpoint goes too, with any Kleron interaction still waiting on it.
    entry.permissions.cancelAll('link-down')
    this.releaseMcp(link)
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
    // A mode the renderer pushed just before this send lands first. The
    // watchdog is already armed, so a Kiro that never answers can't hang it.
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
      this.settleTurn(entry, turn, res.stopReason === 'cancelled' ? 'interrupted' : '')
    } catch (err) {
      // A dropped transport is onLinkDown's to report.
      if (turn.settled || link.down) return
      const message = `Kiro couldn't complete this turn: ${errorMessage(err)}`
      this.settleTurn(entry, turn, '', message)
    }
  }

  /**
   * Lead the prompt with the experience-mode steer when this Kiro session
   * hasn't seen it yet. Only with Kleron's tools attached, since the steer
   * names them.
   */
  private withModeSteer(entry: KiroEntry, link: KiroLink, prompt: ContentBlock[]): ContentBlock[] {
    if (!link.mcp) return prompt
    const steer = this.deps.modeSteer?.(entry.cwd, entry.conversationId)
    if (!steer || steer === entry.modeSteerSent) return prompt
    entry.modeSteerSent = steer
    return [{ type: 'text', text: `<kleron-context>\n${steer}\n</kleron-context>` }, ...prompt]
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
    // ACP: a cancelled turn's pending permission requests are answered `cancelled`.
    entry.permissions.cancelAll('interrupted')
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
    entry.permissions.cancelAll('turn-end')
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
