// AcpChatSession: a chat over ACP, one agent process per Kleron conversation.
import { recordDiagnostic } from '../../diagnostics/record'
import { recordSessionStop } from '../../services/sessionStop'
import type { SessionStopReason } from '../../../shared/sessionStop'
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
import { diedUnexpectedly } from '../../platform/agentExit'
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

const DEFAULT_CANCEL_GRACE_MS = 5000

const DEFAULT_QUESTION_SETTLE_MS = 2000

const EXIT_STATUS_WAIT_MS = 1000

interface AcpSessionParams {
  cwd: string
  mcpServers: McpServer[]
  additionalDirectories?: string[]
}

interface AcpLink<P extends AcpProcess> {
  proc: P
  conn: ClientConnection

  loading: boolean

  closing: boolean
  down: boolean

  downed: Promise<AcpExit | null>
  inbound: number
  clientRequestsInFlight: number
  replayDropped: number
  vendorNotifications: Map<string, number>
  updateKinds: Map<string, number>

  mcp: AcpMcpAttachment | null

  mcpStatus: string | undefined
}

interface PendingTurnQuestion {
  toolName: string
  toolInput: Record<string, unknown>
  toolUseId?: string
  message: string
}

interface AcpTurn {
  settled: boolean
  cancelRequested: boolean
  quietCancel: boolean

  stallMessage: string | null
  watchdog: ReturnType<typeof setInterval> | null
  turnCleanup: (() => void) | null
  pendingQuestion: PendingTurnQuestion | null
  questionSettleTimer: ReturnType<typeof setTimeout> | null
  stall: StallState
  inboundSeen: number

  sawProse: boolean

  failureText: string | null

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

  sessionId: string | undefined

  /**
   * One-shot: fork `sessionId` on the next open instead of loading it. Cleared once that open
   * finishes, so a later re-spawn loads the new id.
   */
  forkPending: boolean
  /** True when a requested `session/load` did not restore history and fell back to `session/new`. */
  lostResume: boolean
  link: AcpLink<P> | null

  spawning: AcpLink<P> | null
  connecting: Promise<AcpLink<P>> | null
  turn: AcpTurn | null

  events: AcpEventState

  roots: string[]

  client: AcpClientSide | null

  permissions: AcpPermissions

  gated: boolean

  toolGate: ToolGate | undefined
  permissionMode: AcpPermissionMode
  config: AcpConfig

  configApplied: Promise<void>

  planWarned: boolean

  modelWarned: boolean

  mcpWarned: boolean

  mcpNoticePending: boolean

  modeSteerSent: string | undefined
  /** Drops the card of a native question the last turn ended on (agy `ask_question`). */
  turnQuestion: AbortController | null
  startedEmitted: boolean

  stderrCollapse: RepeatCollapser
  startedAt: number
}

export class AcpLinkError extends Error {}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function bump(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1)
}

const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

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
        recordDiagnostic({
          level: /fail|error/i.test(event) ? 'warn' : 'info',
          tag: profile.logTag.replaceAll('[', '').replaceAll(']', '').toLowerCase(),
          msg: event,
          data: { conversationId, ...meta }
        }))
  }

  async start(opts: AcpStartOpts): Promise<string> {
    const { conversationId, permissionHandler: handler, toolGate } = opts
    if (this.sessions.has(conversationId)) this.stop(conversationId, 'superseded')
    const cwd = this.deps.resolveCwd(opts.cwd)
    const { dialect } = this.profile
    const clientSide =
      this.profile.clientSide?.({
        roots: () => entry.roots,
        sessionId: () => entry.sessionId,
        spawnEnv: () => this.deps.spawnEnv(),
        log: (event, meta) => this.log(event, conversationId, meta),
        ...(this.deps.checkShellCommand && {
          checkShellCommand: (command) =>
            this.deps.checkShellCommand!({
              conversationId,
              cwd: entry.cwd,
              projectRoot: entry.projectRoot,
              command
            })
        })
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

      kleronMcpServer: () => (handler ? undefined : entry.link?.mcp?.server.name),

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
      lostResume: false,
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
      mcpNoticePending: false,
      modeSteerSent: undefined,
      turnQuestion: null,
      dead: false,
      startedEmitted: false,
      idle: this.idleTimerFor(conversationId),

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

      if (this.sessions.get(conversationId) !== entry) throw new Error(message)
      entry.dead = true
      this.deps.onSessionEnd?.(conversationId)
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
      quietCancel: false,
      stallMessage: null,
      watchdog: null,
      turnCleanup: null,
      pendingQuestion: null,
      questionSettleTimer: null,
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
    const turn = entry.turn
    turn.pendingQuestion = null
    turn.quietCancel = false
    if (turn.questionSettleTimer) {
      clearTimeout(turn.questionSettleTimer)
      turn.questionSettleTimer = null
    }
    void this.cancelTurn(entry, turn)
  }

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
   * A live permission card is a broker interaction, answered before the facade is reached. What
   * lands here is a dismissed policy card (the agent already has its `reject_once`) or a reply for
   * a request already settled: both are no-ops.
   */
  respondToPermission(conversationId: string, decision: PermissionDecision): boolean {
    this.log('permission-stale', conversationId, {
      requestId: decision.requestId,
      policyCard: AcpPermissions.isPolicyCard(decision.requestId)
    })
    return false
  }

  stop(conversationId: string, reason: SessionStopReason): void {
    const entry = this.sessions.get(conversationId)
    if (!entry) return
    this.sessions.delete(conversationId)
    this.flushStderrRepeats(entry)
    recordSessionStop({
      conversationId,
      reason,
      lifetimeMs: Date.now() - entry.startedAt,
      turnRunning: !!entry.turn
    })
    entry.dead = true
    entry.idle.clear()
    const turn = entry.turn
    if (turn) this.finishTurn(entry, turn)
    entry.permissions.cancelAll('stop')
    this.dropTurnQuestion(entry)
    const link = entry.link
    if (link && turn && entry.sessionId) {
      void link.conn.agent.notify('session/cancel', { sessionId: entry.sessionId }).catch(() => {
        // cancel is advisory; the agent transport may already be down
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

  cwdOf(conversationId: string): string | undefined {
    return this.sessions.get(conversationId)?.cwd
  }

  isBusy(conversationId: string): boolean {
    const entry = this.sessions.get(conversationId)
    return !!entry && this.entryBusy(entry)
  }

  /**
   * Ends the idle processes running in matching folders. The chats stay open: the next message
   * starts a new process that resumes the session, and can warn about missing tools again.
   */
  restartIdle(matches: (cwd: string) => boolean): void {
    for (const conversationId of this.sessions.ids()) {
      const entry = this.sessions.get(conversationId)
      if (!entry || this.entryBusy(entry) || !matches(entry.cwd)) continue
      entry.idle.clear()
      entry.mcpWarned = false
      entry.mcpNoticePending = false
      if (entry.link) this.closeLink(entry, entry.link, 'restart')
    }
  }

  private entryBusy(entry: AcpEntry<P>): boolean {
    return (
      !!entry.turn ||
      !!entry.connecting ||
      (entry.link?.clientRequestsInFlight ?? 0) > 0 ||
      this.hasLiveBackgroundCalls(entry)
    )
  }

  lostResume(conversationId: string): boolean {
    return this.sessions.get(conversationId)?.lostResume ?? false
  }

  getSessionId(conversationId: string): string | undefined {
    return this.sessions.get(conversationId)?.sessionId
  }

  protected gateOf(conversationId: string): { gated: boolean; toolGate?: ToolGate } {
    const entry = this.sessions.get(conversationId)
    return { gated: !!entry?.gated, toolGate: entry?.toolGate }
  }

  protected configValue(conversationId: string, id: string): string | undefined {
    return this.sessions.get(conversationId)?.config.values.get(id)
  }

  protected projectRootOf(conversationId: string): string | undefined {
    return this.sessions.get(conversationId)?.projectRoot
  }

  stopAll(): void {
    for (const conversationId of this.sessions.ids()) this.stop(conversationId, 'app-quit')
  }

  async whenIdle(): Promise<void> {
    while (this.reaping.size) await Promise.allSettled([...this.reaping])
  }

  private ensureLink(entry: AcpEntry<P>): Promise<AcpLink<P>> {
    if (entry.link && !entry.link.down) return Promise.resolve(entry.link)
    entry.connecting ??= this.connect(entry).finally(() => {
      entry.connecting = null
    })
    return entry.connecting
  }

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

  private async spawnLink(entry: AcpEntry<P>): Promise<AcpLink<P>> {
    const { conversationId } = entry
    const proc = await this.deps.spawn(
      entry.cwd,
      (line) => {
        const key = normalizeStderrCollapseKey(line)
        const { report, repeats } = entry.stderrCollapse(key, Date.now())
        if (report) this.log('stderr', conversationId, repeats > 0 ? { line, repeats } : { line })
      },
      conversationId
    )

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

  private async openSession(
    entry: AcpEntry<P>,
    link: AcpLink<P>,
    ctx: AcpLinkContext<P>,
    init: InitializeResponse
  ): Promise<string> {
    const { conversationId } = entry
    link.mcp = await this.attachMcp(entry)

    if (link.closing || link.down) this.releaseMcp(link)
    const extraDirs = entry.gated
      ? []
      : (this.deps.additionalDirectories?.({ cwd: entry.cwd, projectRoot: entry.projectRoot }) ??
        [])
    const sendDirs =
      extraDirs.length > 0 && !!init.agentCapabilities?.sessionCapabilities?.additionalDirectories
    entry.roots = acpAllowedRoots(entry.cwd, extraDirs)
    const common: AcpSessionParams = {
      cwd: entry.cwd,
      mcpServers: link.mcp ? [link.mcp.server, ...(link.mcp.extraServers ?? [])] : [],
      ...(sendDirs ? { additionalDirectories: extraDirs } : {})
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
      entry.lostResume = false
      this.noticeMcpDeclared(entry, link)
      return opened.sessionId
    }

    if (resumeId && !entry.forkPending) entry.lostResume = true

    const { profile } = this
    const wanted = { mode: entry.permissionMode, model: entry.model, effort: entry.effort }
    const meta = profile.newSessionMeta?.(wanted)
    const created = await this.request(link, () =>
      link.conn.agent.request('session/new', { ...common, ...(meta ? { _meta: meta } : {}) })
    )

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
   * Kiro answers a load of an id it doesn't have with an empty session: nothing replayed means
   * nothing restored, so no id comes back and `loadedEmpty` spares the lost-context warning.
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
   * Run an ACP request, but if the transport drops underneath it, reject only once the exit status
   * is known, so the caller can describe the exit.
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
   * This brand never dials the MCP bridge it was sent, so say so in chat instead of letting the
   * tools be silently absent.
   */
  private noticeMcpDeclared(entry: AcpEntry<P>, link: AcpLink<P>): void {
    const notice = this.profile.mcpDeclaredNotice
    if (!notice || !link.mcp || entry.mcpWarned) return
    if (this.profile.mcpNoticeDeferred) {
      entry.mcpNoticePending = true
      return
    }
    entry.mcpWarned = true
    this.emit(entry, { type: 'agent:warning', message: notice })
  }

  private fireDeferredMcpNotice(entry: AcpEntry<P>): void {
    if (!entry.mcpNoticePending) return
    entry.mcpNoticePending = false
    entry.mcpWarned = true
    if (this.deps.mcpContacted?.(entry.conversationId) === true) return
    const notice = this.deps.mcpNoticeText?.(entry.conversationId) ?? this.profile.mcpDeclaredNotice
    if (!notice) return
    const warning = typeof notice === 'string' ? { message: notice } : notice
    this.emit(entry, { type: 'agent:warning', ...warning })
  }

  private attachedMcpServerNames(mcp: AcpMcpAttachment | null): string[] | undefined {
    if (!mcp) return undefined
    return [mcp.server.name, ...(mcp.extraServers?.map((s) => s.name) ?? [])]
  }

  private onMcpStatus(entry: AcpEntry<P>, link: AcpLink<P>, status: string, raw?: string): void {
    if (!status || status === link.mcpStatus) return
    link.mcpStatus = status

    const error = raw?.replace(/\bhttps?:\/\/\S+/g, '<url>')
    this.log('mcp-status', entry.conversationId, { status, ...(error ? { error } : {}) })
    if (status !== 'failed' || entry.mcpWarned) return
    entry.mcpWarned = true
    entry.mcpNoticePending = false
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

  private applyConfig(entry: AcpEntry<P>, link: AcpLink<P>): Promise<void> {
    entry.configApplied = entry.configApplied
      .then(() => this.syncConfig(entry, link))
      .catch((err) => this.log('config-failed', entry.conversationId, { error: errorMessage(err) }))
    return entry.configApplied
  }

  /**
   * Only sends values the agent advertised, because Kiro accepts unknown ones silently. The wanted
   * config is recomputed after every set, since a model change re-advertises its effort values.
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
   * A selected model this session doesn't advertise (retired, or another account's) would fail the
   * first prompt. Fall back to the agent's default, keeping the brand, and say so once.
   */
  private recoverStaleModel(entry: AcpEntry<P>): void {
    const models = this.profile.offeredModels(entry.config)
    if (!entry.model || !models?.length || models.includes(entry.model)) return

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

    if (this.profile.isReplay?.(update)) {
      link.replayDropped++
      return
    }
    if (link.loading && TRANSCRIPT_UPDATES.has(update.sessionUpdate)) {
      link.replayDropped++
      return
    }
    // A replayed command list must not resurrect a stale menu; the agent re-advertises live after
    // load. Not counted as replay: a session with no history gets one too.
    if (link.loading && update.sessionUpdate === 'available_commands_update') return
    bump(link.updateKinds, update.sessionUpdate)
    if (update.sessionUpdate === 'config_option_update') {
      const hadModels = entry.config.choices.has('model')
      this.recordConfig(entry, update.configOptions)

      if (!hadModels && entry.config.choices.has('model') && entry.link === link) {
        void this.applyConfig(entry, link)
      }
    } else if (update.sessionUpdate === 'current_mode_update') {
      entry.config.values.set('mode', update.currentModeId)
    }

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

    if (
      entry.turn &&
      update.sessionUpdate === 'agent_message_chunk' &&
      this.catchFailure(entry.turn, update)
    ) {
      this.deps.onUpdate?.(entry.conversationId, update)
      return
    }

    // agy 1.6.1 marks the pending ask_question call failed when we quietly cancel its open
    // prompt; keep its chip unsettled instead of rendering a spurious error.
    if (
      entry.turn?.quietCancel &&
      update.sessionUpdate === 'tool_call_update' &&
      update.status === 'failed' &&
      entry.turn.pendingQuestion?.toolUseId === update.toolCallId
    ) {
      this.deps.onUpdate?.(entry.conversationId, update)
      return
    }

    // A preserved background call's late updates arrive with no turn active: admit them past the
    // transcript gate so its progress and terminal merge instead of vanishing until the next prompt.
    const lateCallId =
      update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update'
        ? update.toolCallId
        : undefined
    const knownCall = lateCallId ? entry.events.tools.get(lateCallId) : undefined
    const lateBackground = !!knownCall && isLiveBackgroundCall(knownCall)
    if (entry.turn || lateBackground || !TRANSCRIPT_UPDATES.has(update.sessionUpdate)) {
      const { resolveMcpResult, matchOwnToolRun } = this.deps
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
        }),
        ...(matchOwnToolRun && {
          matchOwnToolRun: (content: string) => matchOwnToolRun(entry.conversationId, content),
          onUnclearCall: (shape: string, matchedTool?: string) =>
            this.log('tool-name-parse-failed', entry.conversationId, { shape, matchedTool })
        })
      }
      const emitted = normalizeAcpUpdate(update, entry.events, ctx)
      for (const event of emitted) {
        this.emit(entry, event)
        this.noteTurnQuestion(entry, event)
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
    this.emit(entry, { type: 'agent:background-complete', content: line, message: line })
  }

  private hasLiveBackgroundCalls(entry: AcpEntry<P>): boolean {
    for (const call of entry.events.tools.values()) {
      if (isLiveBackgroundCall(call)) return true
    }
    return false
  }

  private flushStderrRepeats(entry: AcpEntry<P>): void {
    for (const { key, repeats } of entry.stderrCollapse.flush()) {
      this.log('stderr', entry.conversationId, { line: key, repeats, flushed: true })
    }
  }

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

  private reapTerminals(entry: AcpEntry<P>): void {
    if (entry.client?.terminalCount) this.track(entry.client.releaseAll())
  }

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

    entry.permissions.cancelAll('link-down')
    this.abandonBackgroundCalls(entry)
    this.releaseMcp(link)
    this.deps.onProcessExit?.(entry.conversationId)
    if (link.closing) return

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
      return
    }
    this.finishTurn(entry, turn)
    entry.dead = true
    const stderr = link.proc.stderrTail()
    const died =
      !!exit && diedUnexpectedly({ oomRuledOut: false, ...exit, stderr: stderr.length > 0 })
    this.emit(entry, {
      type: 'agent:error',
      message: this.profile.describeExit(exit, stderr, link.proc),
      ...(died && { errorCode: 'process-died' })
    })
  }

  private async runTurn(entry: AcpEntry<P>, turn: AcpTurn, prompt: ContentBlock[]): Promise<void> {
    let link: AcpLink<P>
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
      this.settleTurn(entry, turn, turn.quietCancel ? '' : 'interrupted')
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

    // A mode the renderer pushed just before this send lands first. The watchdog is already armed,
    // so an agent that never answers can't hang it.
    await entry.configApplied
    if (turn.settled) return
    if (turn.cancelRequested) {
      this.settleTurn(entry, turn, turn.quietCancel ? '' : 'interrupted')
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
        res.stopReason === 'cancelled' && !turn.quietCancel ? 'interrupted' : '',
        failure ?? this.declinedNotice(turn, res)
      )
    } catch (err) {
      if (turn.settled || link.down) return
      if (turn.quietCancel) {
        this.settleTurn(entry, turn, '')
        return
      }
      const message = `${this.name} couldn't complete this turn: ${errorMessage(err)}`
      this.settleTurn(entry, turn, '', message)
    }
  }

  private noteTurnQuestion(entry: AcpEntry<P>, event: AcpEvent): void {
    const turn = entry.turn
    if (!this.deps.raiseTurnQuestion || entry.gated || !turn || turn.settled) return
    if (event.type !== 'agent:tool-use' || event.toolName !== 'AskUserQuestion') return
    const questions = (event.toolInput as Record<string, unknown> | undefined)?.questions
    if (!Array.isArray(questions) || questions.length === 0) return
    // Defer the card until settleTurn emits turn:end so the renderer is never still streaming
    // when the user answers. Arm a quiet cancel in case the agent leaves session/prompt open.
    turn.pendingQuestion = {
      toolName: 'AskUserQuestion',
      toolInput: { questions },
      ...(event.callId && { toolUseId: event.callId }),
      message: 'Question from agent'
    }
    this.armQuestionSettleTimer(entry, turn)
  }

  private armQuestionSettleTimer(entry: AcpEntry<P>, turn: AcpTurn): void {
    if (turn.questionSettleTimer) clearTimeout(turn.questionSettleTimer)
    const waitMs = this.deps.questionSettleMs ?? DEFAULT_QUESTION_SETTLE_MS
    turn.questionSettleTimer = setTimeout(() => {
      turn.questionSettleTimer = null
      if (turn.settled || turn.cancelRequested || entry.dead || entry.turn !== turn) return
      if (this.activeToolCount(entry) > 0) {
        this.armQuestionSettleTimer(entry, turn)
        return
      }
      this.log('question-settle-cancel', entry.conversationId, { waitMs })
      turn.quietCancel = true
      void this.cancelTurn(entry, turn)
    }, waitMs)
    turn.questionSettleTimer.unref?.()
  }

  private raiseTurnQuestion(entry: AcpEntry<P>, request: PendingTurnQuestion): void {
    const raise = this.deps.raiseTurnQuestion
    if (!raise || entry.gated) return
    this.dropTurnQuestion(entry)
    const controller = new AbortController()
    // Store before invoking raise so a synchronous sendUser inside the callback still aborts it.
    entry.turnQuestion = controller
    const shown = raise({
      conversationId: entry.conversationId,
      emit: (partial) => this.emit(entry, partial),
      request,
      signal: controller.signal
    })
    if (!shown) {
      if (entry.turnQuestion === controller) entry.turnQuestion = null
      this.log('turnQuestion', entry.conversationId, { status: 'busy', callId: request.toolUseId })
    }
  }

  private dropTurnQuestion(entry: AcpEntry<P>): void {
    entry.turnQuestion?.abort()
    entry.turnQuestion = null
  }

  private withModeSteer(
    entry: AcpEntry<P>,
    link: AcpLink<P>,
    prompt: ContentBlock[]
  ): ContentBlock[] {
    if (!link.mcp) return prompt
    const steer = this.deps.modeSteer?.(
      entry.cwd,
      entry.conversationId,
      entry.projectRoot,
      entry.roots
    )
    if (!steer || steer === entry.modeSteerSent) return prompt
    entry.modeSteerSent = steer
    return [{ type: 'text', text: `<kleron-context>\n${steer}\n</kleron-context>` }, ...prompt]
  }

  /**
   * `session/cancel`, then wait for the prompt to settle. A child that ignores the cancel is
   * wedged: settle locally and recycle it, so the next send gets a fresh process that loads the
   * same session.
   */
  private async cancelTurn(entry: AcpEntry<P>, turn: AcpTurn): Promise<void> {
    if (turn.settled || turn.cancelRequested) return turn.done
    turn.cancelRequested = true
    const link = entry.link
    if (!link || !entry.sessionId) return turn.done
    void link.conn.agent.notify('session/cancel', { sessionId: entry.sessionId }).catch(() => {
      // cancel is advisory; the agent transport may already be down
    })

    entry.permissions.cancelAll(turn.quietCancel ? 'turn-end' : 'interrupted')

    if (entry.client) this.track(entry.client.killAll())
    const graceMs = this.deps.cancelGraceMs ?? DEFAULT_CANCEL_GRACE_MS
    const settled = await Promise.race([
      turn.done.then(() => true),
      delay(graceMs).then(() => false)
    ])
    if (settled || turn.settled) return
    this.log('cancel-ignored', entry.conversationId, { graceMs })
    if (entry.link === link) this.closeLink(entry, link, 'cancel-ignored')
    this.settleTurn(entry, turn, turn.quietCancel ? '' : 'interrupted')
  }

  private armWatchdog(entry: AcpEntry<P>, turn: AcpTurn, link: AcpLink<P>): void {
    const timeoutMs = this.deps.turnTimeoutMs()
    turn.stall = initialStallState(Date.now())
    turn.inboundSeen = link.inbound
    const tickMs = this.deps.watchdogTickMs ?? Math.min(5000, Math.max(50, timeoutMs / 4))
    turn.watchdog = setInterval(() => {
      if (turn.settled || turn.cancelRequested) return
      const suspendOnTools = this.deps.suspendTimeoutDuringTools?.() !== false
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

          // Kleron answering a request, an in-progress tool call, or a growing background task log is live
          // work: never treat it as a stall.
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

  private activeToolCount(entry: AcpEntry<P>): number {
    let count = 0
    for (const call of entry.events.tools.values()) {
      // Preserved background calls and user-turn questions don't execute work; leaving them out
      // keeps them from pinning the stall watchdog or delaying a quiet question cancel.
      if (call.background || call.awaitsUserTurn) continue
      if (!call.settled && call.status !== 'completed' && call.status !== 'failed') {
        count++
      }
    }
    return count
  }

  private finishTurn(entry: AcpEntry<P>, turn: AcpTurn): boolean {
    if (turn.settled) return false
    turn.settled = true

    for (const call of [...entry.events.tools.values()]) {
      if (!isLiveBackgroundCall(call)) entry.events.tools.delete(call.callId)
    }
    entry.permissions.cancelAll('turn-end')
    entry.client?.endTurn()
    this.reapTerminals(entry)
    if (turn.watchdog) clearInterval(turn.watchdog)
    turn.watchdog = null
    if (turn.questionSettleTimer) clearTimeout(turn.questionSettleTimer)
    turn.questionSettleTimer = null
    turn.turnCleanup?.()
    turn.turnCleanup = null
    if (entry.turn === turn) entry.turn = null
    turn.resolveDone()
    return true
  }

  private settleTurn(
    entry: AcpEntry<P>,
    turn: AcpTurn,
    message: '' | 'interrupted',
    warning?: string
  ): void {
    if (turn.settled) return

    const pendingQuestion = turn.pendingQuestion
    const questionAlreadyCompleted =
      pendingQuestion?.toolUseId != null &&
      entry.events.tools.get(pendingQuestion.toolUseId)?.settled === true
    turn.pendingQuestion = null

    const ctx = { cwd: entry.cwd, dialect: this.profile.dialect }
    for (const event of settleAcpTurn(entry.events, ctx)) this.emit(entry, event)
    this.finishTurn(entry, turn)
    // An interrupted turn may have been too short to connect, so the next one decides.
    if (message !== 'interrupted') this.fireDeferredMcpNotice(entry)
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
    if (
      pendingQuestion &&
      !questionAlreadyCompleted &&
      message === '' &&
      !card &&
      !entry.dead &&
      !entry.turn
    ) {
      this.raiseTurnQuestion(entry, pendingQuestion)
    }
  }

  /**
   * agy reports some failures as reply text (`⚠ agent executor error:`). A reply that opens with
   * it is a failed turn, so its text becomes the settle card. True when the chunk was taken.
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

  private emitPromptUsage(entry: AcpEntry<P>, res: PromptResponse): void {
    const usage = res.usage
    if (!usage) return
    this.emit(entry, {
      type: 'agent:usage',
      message: 'usage snapshot',
      usageSource: this.profile.dialect.usageSource,
      turnInputTokens: usage.inputTokens,
      turnOutputTokens: usage.outputTokens
    })
  }

  private idleTimerFor(conversationId: string): IdleTimer {
    const current = (): AcpEntry<P> | undefined => this.sessions.get(conversationId)
    return this.sessions.idleTimer(conversationId, {
      timeoutMs: () => this.deps.idleTimeoutMs(),
      busy: () => {
        const entry = current()
        return !!entry && this.entryBusy(entry)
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
