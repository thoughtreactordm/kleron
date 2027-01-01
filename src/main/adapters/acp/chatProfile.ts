/**
 * The shapes an ACP agent adapter plugs into `AcpChatSession`: its profile
 * (what the agent does differently), the session's injected deps, and the
 * start options. Electron-free.
 */
import type {
  ClientCapabilities,
  ClientConnection,
  CreateTerminalRequest,
  CreateTerminalResponse,
  InitializeResponse,
  KillTerminalRequest,
  KillTerminalResponse,
  McpServer,
  ReadTextFileRequest,
  ReadTextFileResponse,
  ReleaseTerminalRequest,
  ReleaseTerminalResponse,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionConfigOption,
  SessionNotification,
  TerminalOutputRequest,
  TerminalOutputResponse,
  WaitForTerminalExitRequest,
  WaitForTerminalExitResponse,
  WriteTextFileRequest,
  WriteTextFileResponse
} from '@agentclientprotocol/sdk'
import type { ClaudePermissionMode, PermissionHandler, ToolGate } from '../../../shared/permissions'
import type { StreamEvent } from '../../../shared/streamEvents'
import type { AcpExit, AcpProcess } from './acpProcess'
import type { AcpEvent, AcpMcpFallbackResult, AcpOwnToolRun } from './events'
import type { AcpDecide, AcpPermissionDialect } from './permissions'

/** Kleron's composer modes, as they apply to an ACP agent. */
export type AcpPermissionMode = 'default' | 'auto' | 'plan'

/** The agent's session config options, as last reported (`select` options only). */
export interface AcpConfig {
  values: Map<string, string>
  choices: Map<string, string[]>
  /** The last non-plan `mode`, to return to when Kleron leaves Plan. */
  baseMode: string | undefined
  /** Standard ACP `models.availableModels` ids, when the agent lists them (agy does). */
  models: string[] | undefined
  /** Standard ACP `models.currentModelId`: the session's own default. */
  currentModel: string | undefined
}

export interface AcpWanted {
  mode: AcpPermissionMode
  model: string | undefined
  /** Kleron's effort level; the profile maps it onto what the model advertises. */
  effort: string | undefined
}

/**
 * The client side of `fs/*` and `terminal/*` an agent may call (Kiro's
 * `clientTools.ts`), with the approval bookkeeping its terminals need.
 */
export interface AcpClientSide {
  readonly terminalCount: number
  readTextFile(params: ReadTextFileRequest): Promise<ReadTextFileResponse>
  writeTextFile(params: WriteTextFileRequest): Promise<WriteTextFileResponse>
  createTerminal(
    params: CreateTerminalRequest
  ): CreateTerminalResponse | Promise<CreateTerminalResponse>
  terminalOutput(
    params: TerminalOutputRequest
  ): TerminalOutputResponse | Promise<TerminalOutputResponse>
  waitForExit(params: WaitForTerminalExitRequest): Promise<WaitForTerminalExitResponse>
  killTerminal(params: KillTerminalRequest): Promise<KillTerminalResponse>
  releaseTerminal(
    params: ReleaseTerminalRequest
  ): ReleaseTerminalResponse | Promise<ReleaseTerminalResponse>
  /** Recorded before the reply goes out: a `terminal/create` may follow it. */
  onPermissionAnswered(params: RequestPermissionRequest, response: RequestPermissionResponse): void
  endTurn(): void
  killAll(): Promise<unknown>
  releaseAll(): Promise<unknown>
  clear(): void
}

export interface AcpLinkContext<P extends AcpProcess> {
  conversationId: string
  proc: P
  /** A permission handler or tool gate answers this session (a Familiar's run). */
  gated: boolean
  conn: ClientConnection
  emit(partial: AcpEvent): void
  log(event: string, meta?: Record<string, unknown>): void
  /** Run a request so a dropped transport rejects only once the exit is known. */
  request<T>(send: () => Promise<T>): Promise<T>
}

export interface AcpChatProfile<P extends AcpProcess = AcpProcess> {
  dialect: AcpPermissionDialect
  /** `[KiroAcpSession]`: the log line prefix. */
  logTag: string
  /** Where the turn timeout is set, for the stall warning ("Settings → … → Turn Timeout"). */
  turnTimeoutSetting: string
  clientCapabilities: ClientCapabilities
  /**
   * After `initialize`, before any session opens: the version gate and the
   * sign-in. Throw {@link AcpLinkError} with an actionable message to refuse.
   */
  afterInitialize?(ctx: AcpLinkContext<P>, init: InitializeResponse): Promise<void>
  /** `_meta` for `session/new`: initial values the agent takes there. */
  newSessionMeta?(wanted: AcpWanted): Record<string, unknown> | undefined
  /** Every new/load/fork result, after the session id is known. */
  onSessionOpened?(ctx: AcpLinkContext<P>, result: unknown): void
  /** A `session/load` replay the agent marks as such. Unmarked replay is caught regardless. */
  isReplay?(update: SessionNotification['update']): boolean
  /**
   * Maps Kleron's composer mode onto this brand's ACP mode, replacing the shared
   * acceptEdits/bypassPermissions to auto collapse when its auto mode grants more than the
   * composer name promises (Muse only). allowAuto keeps the global setting's meaning. Absent: the
   * shared mapping.
   */
  modeFor?(mode: ClaudePermissionMode, allowAuto: boolean): AcpPermissionMode
  /** The config the session should run with, in the order to set it. */
  configFor(wanted: AcpWanted, config: AcpConfig): Array<[string, string]>
  /** The Kleron model ids this session offers, or undefined before it says. */
  offeredModels(config: AcpConfig): string[] | undefined
  /** An exit (or a failed spawn) as the user can act on it. */
  describeExit(exit: AcpExit | null, stderr: string[], proc: P): string
  /** A failed `session/new`, when the profile can say more. */
  describeStartError?(err: unknown, proc: P): string | undefined
  /** Agent notifications under the profile's vendor prefix (`_kiro/`). */
  vendorPrefix?: string
  onVendorNotification?(
    method: string,
    params: unknown,
    ctx: {
      /** The Kleron MCP server this process was given, if any. */
      kleronServer: string | undefined
      reportMcpStatus(status: string, error?: string): void
    }
  ): void
  /** Client fs/terminal handlers. Unset: none registered (advertise them off). */
  clientSide?(opts: {
    roots(): readonly string[]
    sessionId(): string | undefined
    spawnEnv(): Record<string, string>
    log(event: string, meta?: Record<string, unknown>): void
    /** Optional shell-check guard evaluated dynamically on every terminal/create (C7). */
    checkShellCommand?(command: string): string | null
  }): AcpClientSide
  /**
   * A reply the agent sends as text when the model call failed (agy's
   * `⚠ agent executor error:`). Such a turn ends with this card, not the text.
   */
  turnFailure?: { matches(text: string): boolean; describe(text: string, proc: P): string }
  /**
   * The agent ends its turn, without a reply, when a permission request is rejected (agy). The
   * chat then says so instead of looking stalled.
   */
  rejectionEndsTurn?: boolean
  /**
   * Shown once per session as an `agent:warning` when a Kleron MCP bridge was declared
   * but this agent may not consume ACP `mcpServers` (Muse: only 1.5.4+ in trusted folders).
   */
  mcpDeclaredNotice?: string
  /**
   * Hold `mcpDeclaredNotice` until the first turn ends, then show it only
   * when the agent never contacted the bridge during that turn (the
   * `mcpContacted` dep). Absent: warn as soon as the session opens.
   */
  mcpNoticeDeferred?: boolean
}

export interface AcpSessionDeps<P extends AcpProcess = AcpProcess> {
  /**
   * Spawn the agent in cwd for conversationId. Tests hand back the fake ACP agent. May be async
   * (agy places its chat hook first).
   */
  spawn(cwd: string, onStderrLine: (line: string) => void, conversationId: string): P | Promise<P>
  emit(event: StreamEvent): void
  /** Renderer broadcast for non-parser channels (`terminal:exit`). */
  broadcast(channel: string, payload: unknown): void
  turnTimeoutMs(): number
  /** Suspend the turn inactivity watchdog while a tool call or background task is active. Defaults to true. */
  suspendTimeoutDuringTools?(): boolean
  /** Optional liveness check (e.g. growing on-disk task log) while a turn is in flight. */
  activeWorkCheck?(ctx: {
    conversationId: string
    sessionId: string | undefined
    cwd: string
  }): boolean
  /**
   * Optional per-turn hook started once `sessionId` is known (e.g. Antigravity's
   * task-log size watchdog). Return a cleanup callback invoked when the turn settles.
   */
  onTurnStart?(ctx: {
    conversationId: string
    sessionId: string
    cwd: string
    cancel(warning: string): void
  }): (() => void) | void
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
  }): Promise<AcpMcpAttachment | null>
  /** Whether the agent has contacted its MCP bridge yet (deferred notice check). */
  mcpContacted?(conversationId: string): boolean
  /**
   * The deferred notice text for a bridge the agent never contacted, called
   * once at the first turn's end. Unset or undefined: the profile's static
   * `mcpDeclaredNotice`. May flip app-side guidance state for the next turn.
   */
  mcpNoticeText?(
    conversationId: string
  ): string | Pick<StreamEvent, 'message' | 'warningAction'> | undefined
  /** The session's steer (`sessionSteer` in the app): isolation, workspace boundary, and squad context. */
  modeSteer?(
    cwd: string,
    conversationId: string,
    projectRoot: string | undefined,
    /** The roots Kleron enforces for this session, cwd first. */
    roots: readonly string[]
  ): string | null
  /**
   * Extra workspace roots the session may touch, also sent as `additionalDirectories` to an agent
   * that supports it. Never asked for a gated (Familiar or headless) session.
   */
  additionalDirectories?(opts: { cwd: string; projectRoot?: string }): string[]
  /** Every live update, after it is normalized. Replay never reaches it. */
  onUpdate?(conversationId: string, update: SessionNotification['update']): void
  /** Every config the agent reports (new/load/set responses, `config_option_update`): the catalog cache. */
  onConfigOptions?(options: readonly SessionConfigOption[]): void
  /** The agent's default model per the catalog, for a selection it no longer advertises. */
  defaultModel?(): string | undefined
  /**
   * Claim the conversation's blocking-interaction slot, show the card and
   * await the user (`requestKleronDecision` in the app). Without it every
   * request that passes Kleron's policy is rejected once.
   */
  requestDecision?: AcpDecide
  /**
   * Shows the question card for a native question the agent ends its turn on (agy ask_question).
   * The answer returns as the next prompt, which completes the call. Aborting signal drops the
   * card. Returns false when another card already holds the conversation.
   */
  raiseTurnQuestion?(opts: {
    conversationId: string
    emit: (partial: Omit<StreamEvent, 'agentId' | 'timestamp'>) => void
    request: {
      toolName: string
      toolInput: Record<string, unknown>
      toolUseId?: string
      message: string
    }
    signal: AbortSignal
  }): boolean
  /** chat.allowAutoPermission. False turns a requested Auto into Default. */
  allowAutoPermission?(): boolean
  /** Optional shell-check guard evaluated dynamically for client terminals (C7). */
  checkShellCommand?(opts: {
    conversationId: string
    cwd: string
    projectRoot?: string
    command: string
  }): string | null
  /** A conversation's child process is gone, for any reason (its terminals are already reaped). */
  onProcessExit?(conversationId: string): void
  /** A conversation's session was stopped for good; the listener revokes its MCP bridge. */
  onSessionEnd?(conversationId: string): void
  /**
   * Optional fallback for completed MCP tool calls that arrive with empty
   * output over ACP (e.g. `agy acp`), keyed by conversation + server + tool + args.
   */
  resolveMcpResult?(
    conversationId: string,
    serverName: string,
    toolName: string,
    input: Record<string, unknown>
  ): AcpMcpFallbackResult | null
  /** The Kleron tool run in this conversation that returned exactly `content`. */
  matchOwnToolRun?(conversationId: string, content: string): AcpOwnToolRun | null
  log?(event: string, conversationId: string, meta?: Record<string, unknown>): void
  /** Test overrides. */
  watchdogTickMs?: number
  cancelGraceMs?: number
  questionSettleMs?: number
}

export interface AcpMcpAttachment {
  server: McpServer
  /** Additional Kleron-managed MCP servers (e.g. approved widget companions). */
  extraServers?: McpServer[]
  /** Revoke the endpoint. Idempotent. */
  release(): void
}

export interface AcpStartOpts {
  conversationId: string
  cwd: string
  model?: string
  /** Kleron's effort level, applied only where the model advertises it. */
  effort?: string
  resumeSessionId?: string
  /**
   * With resumeSessionId: fork that session instead of continuing it. The new session gets the
   * history under a new id; the original is left as it was. Agents that can't fork start fresh.
   */
  forkSession?: boolean
  agentLabel?: string
  /** Binds the session's Kleron tools to this PM root; unset means the open project. */
  projectRoot?: string
  /** Answers every session/request_permission main-side instead of the card. */
  permissionHandler?: PermissionHandler
  /**
   * Decides every session/request_permission first (a Familiar run), ahead of the Kleron MCP
   * auto-allow. What it allows is allowed once, with no card, unless a permissionHandler also has
   * a say.
   */
  toolGate?: ToolGate
}
