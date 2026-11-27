// AntigravitySession — agentic runtime for the `antigravity` brand, driving
// Google's Cascade agent loop over a local Antigravity `language_server`
// process (Connect-RPC-over-HTTPS). No CLI to spawn, and tool execution for
// everything except Kleron's own MCP tools happens SERVER-SIDE inside
// Antigravity itself (file read/write/list, shell commands) — this session
// does not gate or dispatch those calls, it only narrates the trajectory as
// StreamEvents, the same "no text parser, synthesize StreamEvents directly at
// the source" pattern HttpAgenticSession uses (see that file's header).
//
// Kleron's own tools reach a Cascade turn through a REAL external MCP
// connection: Antigravity's language server calls back into
// `KleronMcpService` over Streamable HTTP. That server already mints a
// unique per-conversation URL (`/mcp/<sessionToken>`) — but Nimbalyst's own
// reverse-engineering of Antigravity found the language server caches ONE
// MCP client connection per **server name** across the entire IDE, not per
// conversation. So this session gives every conversation its own MCP
// `serverName` (derived from the session token), not a fixed literal —
// sidestepping that cache collision entirely rather than trying to
// correlate it after the fact.

import os from 'os'
import path from 'path'
import { settingsService } from '../../services/SettingsService'
import { findOutsideRootsWrite, revertEscapedWrite } from '../../services/delegate/writeGuard'
import { NO_MATCH_REASON, endBackgroundCommand } from './endBackgroundCommand'
import { resolveAgentCwd } from '../../util/resolveCwd'
import { broadcast } from '../../services/windowBroadcast'
import { kleronMcpService } from '../../services/KleronMcpService'
import {
  InteractionBusyError,
  kleronMcpInteractionBroker
} from '../../services/KleronMcpInteractionBroker'
import {
  interactionTimeoutMinutes,
  requestKleronDecision
} from '../../services/requestKleronDecision'
import type {
  ClaudePermissionMode,
  PermissionDecision,
  StreamSessionStartOpts
} from '../../services/ClaudeStreamSession'
import { clipToolResult, type StreamEvent, type BackgroundTask } from '../../../shared/streamEvents'
import { AntigravityDisabledError, AntigravityServerManager } from './AntigravityServerManager'
import { AntigravityCascadeClient, type CascadeInteractionMode } from './AntigravityCascadeClient'
import {
  AntigravityCascadeProtocol,
  delay,
  isTerminalStepStatus,
  type CascadeInteractionHandler,
  type CascadeProtocolEvent
} from './AntigravityCascadeProtocol'
import { CASCADE_FILE_EDIT_TOOLS, cascadePathArgs } from './cascadeEditSnapshots'
import {
  accumulateCascadeUsage,
  beginCascadeUsageTurn,
  newCascadeUsageTotals,
  setCascadeContextWindow,
  type CascadeStepUsage,
  type CascadeUsageTotals
} from './cascadeUsage'
import { buildAntigravitySystemPrompt, loadProjectRules } from './cascadeSystemPrompt'
import { applyAntigravityServerConfig } from './serverConfig'
import { DEFAULT_GEMINI_MODEL_KEY } from './models'
import type { McpEndpointInput } from './cascadeMcpConfig'
import type { DelegatorAssertiveness } from '../../../shared/settings/types'
import { routingProfileSummaries, type RoutingProfileSummary } from '../../../shared/delegate/route'
import { getAdapter } from '../../../shared/adapters'
import { chatToolScope, gatedKleronToolNames, kleronToolGateInput } from '../../kleron-tools'
import { sessionSteer } from '../../kleron-tools/modeSteer'

/** Sent once per session before the first real turn; stays in the cascade's history. */
const MCP_WARMUP_TEXT =
  'Session setup: Kleron has attached its tools for this conversation. No reply is needed; wait for the next message.'
/** Upper bound on waiting for the language server to connect to Kleron's MCP server. */
const MCP_WARMUP_HANDSHAKE_TIMEOUT_MS = 3000
/** Upper bound on waiting for the cancelled warm-up input to be processed. */
const MCP_WARMUP_SETTLE_TIMEOUT_MS = 3000
const MCP_WARMUP_SETTLE_POLL_MS = 100

interface AntigravitySessionEntry {
  conversationId: string
  terminalId: string
  cwd: string
  model: string
  agentLabel: string
  /** Persisted across turns so a later turn reattaches instead of starting fresh. */
  cascadeId: string | undefined
  abort: AbortController | null
  dead: boolean
  idleTimer: ReturnType<typeof setTimeout> | null
  startedAt: number
  /** Kleron MCP bridge session for this conversation, issued once at start(). */
  mcpSessionToken: string | undefined
  mcpServerName: string | undefined
  /** A Hub-scope chat (spec-hub H30): its bridge carries the Hub tools. */
  hub: boolean
  /** The endpoint's own URL, as issued — never reconstructed from parts. */
  mcpEndpointUrl: string | undefined
  /** Set once this session's MCP warm-up has run (WS21-15); never repeats. */
  mcpWarmed: boolean
  /**
   * AGENTS.md contents, loaded once by `start()` (see `loadProjectRules` in
   * cascadeSystemPrompt.ts) so `buildSystemPrompt()` never touches the
   * filesystem on the turn path. Undefined until that load resolves, and
   * stays undefined if the file is absent or unreadable.
   */
  projectRules: string | undefined
  /**
   * Cascade interaction mode for this session's NEXT turn (read fresh at
   * runTurn() time, so a mid-turn change never touches the in-flight one).
   * Defaults to `'auto-allow'` -- today's existing behavior -- so a turn sent
   * before the renderer ever calls setPermissionMode() is unaffected. `'ask'`
   * is [LIVE] for `run_command` only: a `permission`-kind WAITING step,
   * confirmed live 2026-09-16 for both allow and deny (see PROTOCOL.md).
   * File writes do not gate under 'ask' today.
   */
  interactionMode: CascadeInteractionMode
  /**
   * Background work still in flight when the model's own turn went terminal
   * -- a `schedule` timer, a backgrounded `run_command`, or a native
   * `invoke_subagent` child (see `AntigravityCascadeProtocol`'s
   * `background_task_started`/`subagents_spawned` events). Survives across
   * turns: a task launched in turn N may only report back (via a
   * `SYSTEM_MESSAGE`) in turn N+1 or later. Keyed by the brand id
   * (`BackgroundTask.id`) a SYSTEM_MESSAGE's `sender` is matched against.
   */
  outstanding: Map<string, BackgroundTask>
  /**
   * True only while `driveTurn()` is blocked inside `waitForBackgroundTasks()`
   * -- the visible turn was already closed with `turn:waiting`, so a new
   * `sendUser()` may restart cleanly instead of rejecting with
   * 'turn-in-flight', and the idle timer must not reap a session that is
   * silent by design.
   */
  parked: boolean
  /**
   * Settles once the CURRENT `driveTurn()` chain -- including its own
   * `.then()/.catch()/.finally()` in `startTurn()` -- is fully done.
   * `sendUser()`'s parked-restart path awaits this before starting the next
   * turn so the old and new turns never race the same cascadeId/controller.
   */
  turnPromise: Promise<void> | null
  /**
   * The server-side stop `interrupt()` fired. `driveTurn()` waits for it
   * before sending: otherwise the stop could land after the new turn's send
   * and cancel the turn the user just started. Never rejects.
   */
  stopping: Promise<void> | null
  /**
   * Set just before aborting the CURRENT turn's controller from a
   * parked-restart `sendUser()`, so `startTurn()`'s own settlement handler
   * knows this particular abort was already accounted for (the new turn owns
   * closing the visible turn) and must not emit anything for the old one.
   * Cleared by that same handler once observed -- see `startTurn()`.
   */
  pendingClose: boolean
  /**
   * The send waiting behind an unwinding turn (see `chainRestart()`), until it
   * starts. `interrupt()` cancels it: a Stop must also stop a turn that has
   * not begun yet.
   */
  queuedRestart: { cancelled: boolean } | null
  /**
   * Every native `invoke_subagent` child ever spawned this session, keyed by
   * `conversationId`, retained even after the task is cleared from
   * `outstanding`. A child can `send_message` a second time after its first
   * report already resolved the task (observed on-disk: steps 81 then 115 of
   * the evidence trail, two separate children reporting minutes apart) --
   * this is what lets that SECOND `SYSTEM_MESSAGE` still resolve to a fresh
   * `agent:task-done` (the renderer merges by id) instead of being dropped as
   * an unknown sender.
   */
  knownChildren: Map<string, BackgroundTask>
  /**
   * The command line behind each backgrounded `run_command` task, by task id,
   * from the step's `taskDetails`. Stop uses it to find and end the process,
   * which the server never does itself (WS21-37). Kept until the task reports
   * back or is ended.
   */
  taskCommands: Map<string, { commandLine: string; isDaemon: boolean; startedAt: number }>
  /**
   * Where the last completed leg left this cascade's trajectory, kept ACROSS
   * turns. `cursor` seeds the next turn's pre-send cursor capture so a
   * long-lived cascade stops re-fetching its whole history from offset 0 every
   * turn; `trajectoryId` seeds a `resume()` leg, which has no USER_INPUT echo
   * to harvest one from. Tagged with the cascade it was measured against and
   * ignored if that ever changes, since neither value means anything against a
   * different trajectory.
   */
  trajectoryCursor: { cascadeId: string; cursor: number; trajectoryId?: string } | null
  /** Token counts for `agent:usage` (WS9-23); the turn share resets per turn:start. */
  usage: CascadeUsageTotals
}

/** A backgrounded command Stop may end, keyed back to its task. */
type TaskCommand = { taskId: string; commandLine: string; isDaemon: boolean; startedAt: number }

/** What one `run()`/`resume()` leg reports when it reaches its terminal step. */
type CascadeLegEnd = { cursor: number; trajectoryId?: string }

function slog(event: string, conversationId: string, meta?: Record<string, unknown>): void {
  console.log(
    `[AntigravitySession] ${JSON.stringify({ event, conversationId, ts: Date.now(), ...meta })}`
  )
}

function makeTerminalId(conversationId: string): string {
  return `stream:${conversationId}`
}

/** Short one-line summary for the narrated tool-use card. */
function describeToolCall(toolName: string, args: Record<string, unknown>): string {
  const path = cascadePathArgs(args)[0]
  if (typeof path === 'string') return `${toolName}: ${path}`
  if (typeof args.command === 'string') {
    const cmd = args.command
    return `${toolName}: ${cmd.length > 80 ? cmd.slice(0, 80) + '…' : cmd}`
  }
  return toolName
}

/** Cascade tool names that run a shell command — narrated as shell-cmd cards. */
const SHELL_CMD_TOOL_NAMES = new Set(['run_command'])

/**
 * `invoke_subagent`'s announced tool-call args, by observed shape:
 * `{"Subagents":[{"Role":...,"Prompt":...,"Model":...}, ...]}` — PascalCase
 * keys as seen on the wire (step 35 of the evidence trail), tolerated
 * lowercase too since the protocol layer never asserts a casing for
 * arbitrary tool arguments. Used only to backfill role/prompt/model when
 * `AntigravityCascadeProtocol`'s `subagents_spawned` event left them
 * undefined (the generic-text result path — see that event's own header).
 */
function extractAnnouncedSubagentSpecs(
  args: Record<string, unknown> | undefined
): Array<{ role?: string; prompt?: string; model?: string }> {
  const list = args?.Subagents ?? args?.subagents
  if (!Array.isArray(list)) return []
  return list.map((item) => {
    const rec = (item ?? {}) as Record<string, unknown>
    const role = rec.Role ?? rec.role
    const prompt = rec.Prompt ?? rec.prompt
    const model = rec.Model ?? rec.model
    return {
      ...(typeof role === 'string' ? { role } : {}),
      ...(typeof prompt === 'string' ? { prompt } : {}),
      ...(typeof model === 'string' ? { model } : {})
    }
  })
}

function eventTypeFor(toolName: string): StreamEvent['type'] {
  if (CASCADE_FILE_EDIT_TOOLS.has(toolName)) return 'agent:file-edit'
  if (SHELL_CMD_TOOL_NAMES.has(toolName)) return 'agent:shell-cmd'
  return 'agent:tool-use'
}

/**
 * Map the CLI-centric facade mode (`ClaudePermissionMode`, shared by every
 * brand's setPermissionMode()) onto Cascade's own interaction mode. Mirrors
 * `HttpAgenticSession.setPermissionMode()`'s mapping: `acceptEdits` and
 * `bypassPermissions` mean "don't ask", everything else means "ask". `'plan'`
 * has no Cascade-native analogue (no plan-only executor config was probed),
 * so it also maps to `'ask'` rather than silently behaving like auto-allow.
 * `'deny-all'` stays unprobed and is never selected here.
 *
 * `'plan'` is intentionally absent from `antigravity.ts`'s
 * `capabilities.permissionModes`, so the UI never offers it — `'ask'` mode
 * was proven live to gate `run_command` but NOT `write_to_file`, so `'plan'`'s
 * entire premise (no writes) can't be honestly delivered yet. Don't re-add
 * `'plan'` to that list without a real write-gating story first.
 */
function toInteractionMode(mode: ClaudePermissionMode): CascadeInteractionMode {
  return mode === 'acceptEdits' || mode === 'bypassPermissions' ? 'auto-allow' : 'ask'
}

/** A `tool_call` event's args, kept until its matching `tool_result` (or, for
 *  `invoke_subagent`, its `subagents_spawned` event) arrives. */
type PendingToolCall = { id: string; name: string; args: Record<string, unknown> }

/**
 * Cap on `AntigravitySessionEntry.knownChildren`. That map is retention, not
 * bookkeeping — it exists so a child's SECOND `send_message` still resolves
 * after the first cleared it from `outstanding` — so it never shrank on its
 * own and grew without bound across a long-lived session. Well past any
 * plausible fan-out, and eviction is oldest-first (Map preserves insertion
 * order), so the entries most likely to still report back are the ones kept.
 */
const MAX_KNOWN_CHILDREN = 200

export class AntigravitySession {
  private sessions = new Map<string, AntigravitySessionEntry>()
  private readonly server = AntigravityServerManager.shared()
  private readonly cascadeClient = new AntigravityCascadeClient(this.server)
  private readonly cascadeProtocol = new AntigravityCascadeProtocol(this.protocolOptions())
  /** Poll cadence while parked on background work. Overridable for tests only. */
  private readonly parkPollIntervalMs: number

  constructor(opts?: { parkPollIntervalMs?: number }) {
    this.parkPollIntervalMs = opts?.parkPollIntervalMs ?? 2500
  }

  /**
   * Apply Kleron settings to the (singleton) server manager. Runs on every
   * `start()`: this used to latch on a `configured` flag that was never reset,
   * so the FIRST session of the app baked in `antigravity.overrideIdeVersion`
   * and every later session ignored the user changing it until a restart.
   * `configure()` is idempotent by its own contract (see `serverConfig.ts`),
   * and a per-session settings read is not a hot path.
   */
  private applyServerConfig(): void {
    applyAntigravityServerConfig(this.server)
  }

  private turnTimeoutMs(): number {
    try {
      return settingsService.get('antigravity.turnTimeoutMs')
    } catch {
      return 120_000
    }
  }

  private mcpEnabled(): boolean {
    try {
      return settingsService.get('agents.mcp.enabled')
    } catch {
      return true
    }
  }

  private idleTimeoutMinutes(): number {
    try {
      return settingsService.get('chat.claudeSessionIdleTimeoutMinutes')
    } catch {
      return 60
    }
  }

  private endCommandsOnClose(): boolean {
    try {
      return settingsService.get('antigravity.endCommandsOnClose') === true
    } catch {
      return false
    }
  }

  /** How long a turn that ended with background work still outstanding stays
   *  parked before giving up quietly. 0 ends the turn immediately -- see
   *  `driveTurn()`. Falls back to the schema default (900s). */
  private backgroundWaitMaxSeconds(): number {
    try {
      return settingsService.get('antigravity.backgroundWaitMaxSeconds')
    } catch {
      return 900
    }
  }

  /** Push updates with a polling fallback, or polling only (WS21-30). */
  private transportSetting(): 'auto' | 'poll' {
    try {
      return settingsService.get('antigravity.transport') === 'poll' ? 'poll' : 'auto'
    } catch {
      return 'auto'
    }
  }

  /**
   * Shared by the no-handler instance and the per-turn 'ask' instances. The
   * transport is a getter, read at each leg's start, so a settings change
   * applies to the next turn without rebuilding the shared instance.
   */
  private protocolOptions(): ConstructorParameters<typeof AntigravityCascadeProtocol>[0] {
    return {
      cascadeClient: this.cascadeClient,
      transport: () => this.transportSetting(),
      serverVersion: () => this.server.runningOwnedIdeVersion()
    }
  }

  /** Whether the Delegator is enabled — guards the delegator prompt steer. Mirrors
   *  ClaudeStreamSessionService's own guarded read of the same setting. */
  private delegatorEnabled(): boolean {
    try {
      return settingsService.get('agents.delegator.enabled')
    } catch {
      return false
    }
  }

  /** Whether delegator smart routing is on — adds the omit-`model` steer. */
  private delegatorRouterEnabled(): boolean {
    try {
      return settingsService.get('agents.delegator.router.enabled') === true
    } catch {
      return false
    }
  }

  /** The routing profiles the omit-`model` steer lists. Mirrors
   *  ClaudeStreamSessionService.delegatorRoutingProfiles(). */
  private delegatorRoutingProfiles(): RoutingProfileSummary[] {
    try {
      return routingProfileSummaries(
        settingsService.get('agents.delegator.router.profiles'),
        settingsService.get('agents.delegator.router.activeProfile')
      )
    } catch {
      return []
    }
  }

  /** How hard to steer toward the delegate tools (falls back to `insist`). Mirrors
   *  ClaudeStreamSessionService.delegatorAssertiveness(). */
  private delegatorAssertiveness(): DelegatorAssertiveness {
    try {
      const v = settingsService.get('agents.delegator.assertiveness') as DelegatorAssertiveness
      if (v === 'suggest' || v === 'encourage' || v === 'insist' || v === 'force') return v
      return 'insist'
    } catch {
      return 'insist'
    }
  }

  /**
   * Register a session. No RPC yet — the cascade starts (or reattaches) on
   * the first sendUser, same as HttpAgenticSession's lazy-start pattern.
   */
  async start(opts: StreamSessionStartOpts & { agentLabel?: string }): Promise<string> {
    this.applyServerConfig()
    // The opt-in (WS40-2) covers every caller (chat, kanban runs, squad jobs),
    // not just the pickers that hide the brand.
    if (!this.server.isEnabled()) throw new AntigravityDisabledError()
    const { conversationId } = opts
    const cwd = resolveAgentCwd(opts.cwd)
    const terminalId = makeTerminalId(conversationId)

    if (this.sessions.has(conversationId)) this.stop(conversationId)

    // Kicked off in parallel with MCP issuance below and awaited once, right
    // before this session's ONE synchronous entry read (buildSystemPrompt()) —
    // real file I/O belongs here, at session start, never on the turn path.
    const projectRulesPromise = loadProjectRules(cwd)

    let mcpSessionToken: string | undefined
    let mcpServerName: string | undefined
    let mcpEndpointUrl: string | undefined
    if (this.mcpEnabled()) {
      try {
        const endpoint = await kleronMcpService.issueSession({
          conversationId,
          brand: 'antigravity',
          agentLabel: opts.agentLabel ?? 'Antigravity',
          transport: 'stream-session',
          terminalId,
          projectRoot: opts.projectRoot,
          cwd
        })
        mcpSessionToken = endpoint.sessionToken
        mcpEndpointUrl = endpoint.url
        // A unique server name per conversation — see the file header on why
        // a fixed literal here would be unsafe.
        mcpServerName = `kleron-${endpoint.sessionToken.slice(0, 8)}`
      } catch (err) {
        slog('mcp-issue-failed', conversationId, { error: String(err) })
      }
    }

    const projectRules = await projectRulesPromise

    const entry: AntigravitySessionEntry = {
      conversationId,
      terminalId,
      cwd,
      model: opts.model || DEFAULT_GEMINI_MODEL_KEY,
      agentLabel: opts.agentLabel ?? 'Antigravity',
      // Reattaching a dead/restarted session: seed the cascade id so the
      // first turn resumes rather than starting fresh.
      cascadeId: opts.resumeSessionId,
      abort: null,
      dead: false,
      idleTimer: null,
      startedAt: Date.now(),
      mcpSessionToken,
      mcpServerName,
      hub: chatToolScope({ conversationId, projectRoot: opts.projectRoot }).hub,
      mcpEndpointUrl,
      mcpWarmed: false,
      projectRules,
      interactionMode: 'auto-allow',
      outstanding: new Map(),
      parked: false,
      turnPromise: null,
      stopping: null,
      pendingClose: false,
      queuedRestart: null,
      knownChildren: new Map(),
      taskCommands: new Map(),
      trajectoryCursor: null,
      usage: newCascadeUsageTotals()
    }
    if (this.sessions.has(conversationId)) this.stop(conversationId)
    this.sessions.set(conversationId, entry)
    this.resetIdleTimer(conversationId)
    slog('start', conversationId, { terminalId, model: entry.model, mcp: !!mcpSessionToken })
    return terminalId
  }

  private mcpEndpointsFor(entry: AntigravitySessionEntry): McpEndpointInput[] {
    if (!entry.mcpSessionToken || !entry.mcpServerName || !entry.mcpEndpointUrl) return []
    return [
      {
        serverName: entry.mcpServerName,
        url: entry.mcpEndpointUrl,
        bearerToken: entry.mcpSessionToken
      }
    ]
  }

  /**
   * Additive context appended to Cascade's own built-in agent prompt (see
   * cascadeSystemPrompt.ts): project rules (AGENTS.md, cached on `entry` by
   * start() — see `loadProjectRules`) always when present, plus the Kleron
   * tool explainer and delegator steer whenever Kleron's MCP tools are
   * actually attached, since their `serverName` is an opaque per-conversation
   * token (`kleron-xxxxxxxx`) the model has no other way to make sense of.
   * Synchronous by construction — no fs access on the turn path.
   */
  private buildSystemPrompt(entry: AntigravitySessionEntry): string | undefined {
    return buildAntigravitySystemPrompt({
      projectRules: entry.projectRules,
      delegatorEnabled: this.delegatorEnabled(),
      delegatorAssertiveness: this.delegatorAssertiveness(),
      delegatorRouterEnabled: this.delegatorRouterEnabled(),
      delegatorRoutingProfiles: this.delegatorRoutingProfiles(),
      mcpServerName: entry.mcpServerName,
      kleronToolNames: entry.mcpServerName ? this.advertisedKleronToolNames(entry.hub) : undefined,
      modeSteer: entry.mcpServerName ? sessionSteer(entry.cwd, entry.conversationId) : undefined
    })
  }

  /**
   * Names of the Kleron MCP tools this conversation's bridge actually exposes,
   * gated exactly as KleronMcpService.buildServerFor gates them (same brand
   * capabilities, same `stream-session` transport the session was issued with).
   * Names only: Antigravity already writes each tool's schema to disk.
   */
  private advertisedKleronToolNames(hub: boolean): string[] {
    const caps = getAdapter('antigravity').capabilities
    return gatedKleronToolNames(
      kleronToolGateInput({
        nativeInteractionTools: caps.nativeInteractionTools,
        transport: 'stream-session',
        planFlow: caps.planFlow,
        taskSource: caps.taskSource,
        hub
      })
    )
  }

  /**
   * Answer a `permission`-kind WAITING step (today: `run_command` -- see
   * PROTOCOL.md's interaction-modes section) by reusing the Kleron MCP
   * broker's blocking-interaction flow: the same `agent:permission-request`
   * card / `claudeStream:respondToPermission` round trip every other gated
   * tool call in Kleron already uses (`requestKleronDecision`). [LIVE]: confirmed against a
   * real server 2026-09-16 for both allow and deny.
   *
   * Any other `requestedInteraction` kind (askQuestion, filePermission, mcp,
   * approvalInteraction, elicitation, ...) has never been observed live, and
   * a plain allow/deny decision cannot answer most of them meaningfully
   * anyway -- this declines (returns null) rather than guess, exactly the
   * behavior of running with no handler at all.
   */
  private buildInteractionHandler(
    entry: AntigravitySessionEntry,
    pendingCalls: Map<string, PendingToolCall>
  ): CascadeInteractionHandler {
    return async (req) => {
      if (req.kind !== 'permission') {
        slog('interaction-declined', entry.conversationId, { kind: req.kind })
        return null
      }

      // The announcing tool_call event (already processed by runTurn()'s loop
      // before this step can reach WAITING) carries clean, already-parsed
      // args; the WAITING step's own `generic.args` is a fallback only --
      // confirmed live to arrive with every value stringified, even booleans.
      const toolCallId = req.step.metadata?.toolCall?.id
      const announced = toolCallId ? pendingCalls.get(toolCallId) : undefined
      const toolName = announced?.name ?? req.step.metadata?.toolCall?.name ?? 'run_command'
      const toolInput =
        announced?.args ?? ((req.step.generic?.args ?? {}) as Record<string, unknown>)

      let decision: PermissionDecision
      try {
        decision = await requestKleronDecision({
          conversationId: entry.conversationId,
          // Answers a native Cascade tool call, not a Kleron MCP one; the
          // session's bridge token (when issued) still scopes its revocation.
          sessionToken: entry.mcpSessionToken,
          emit: (partial) => this.emit(entry, partial),
          request: { toolName, toolInput, message: describeToolCall(toolName, toolInput) }
        })
      } catch (err) {
        // Busy: the conversation already has a live interaction (e.g. a Kleron
        // MCP tool's own question card) -- decline rather than stack a second.
        const event =
          err instanceof InteractionBusyError ? 'interaction-busy' : 'interaction-failed'
        slog(event, entry.conversationId, { toolName, error: String(err) })
        return null
      }
      // A human may have taken minutes; the turn may be gone by now.
      if (req.abortSignal?.aborted) return null

      return {
        permission: {
          allow: decision.behavior === 'allow',
          // `userDenyInstruction` is [LIVE]-confirmed to reach the model as
          // the reason a denied command was refused -- only meaningful (and
          // only sent) on a deny.
          ...(decision.behavior === 'deny' && decision.message
            ? { userDenyInstruction: decision.message }
            : {})
        }
      }
    }
  }

  /**
   * Run one Cascade turn: ensure/reattach the cascade, then stream its
   * events. Rejects only for a truly in-flight turn (`entry.abort` set and
   * NOT parked) -- a session parked on background work (see `driveTurn()`)
   * restarts cleanly instead, since its visible turn already closed with
   * `turn:waiting`.
   */
  sendUser(conversationId: string, text: string): boolean {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) {
      slog('sendUser', conversationId, { status: 'rejected', reason: 'dead-or-missing' })
      return false
    }
    if (entry.abort && !entry.parked) {
      if (!entry.abort.signal.aborted) {
        slog('sendUser', conversationId, { status: 'rejected', reason: 'turn-in-flight' })
        return false
      }
      // interrupt() already aborted this turn, but driveTurn() takes a few
      // hundred ms to unwind before startTurn()'s .finally() clears
      // `entry.abort`. A send landing in that window (Stop then type, or the
      // queue's push path) used to be rejected as 'turn-in-flight' -- and the
      // renderer's optimistic bubble was then closed by the OLD turn's
      // turn:end as "no text output" (observed live 2026-09-22, 231ms gap).
      // Queue the new turn behind the old settlement instead, exactly like
      // the parked restart below: `pendingClose` makes the old settlement
      // emit nothing, so the new turn owns the visible bubble.
      if (entry.pendingClose) {
        slog('sendUser', conversationId, { status: 'rejected', reason: 'restart-already-pending' })
        return false
      }
      slog('sendUser', conversationId, { status: 'restart-after-interrupt' })
      entry.pendingClose = true
      this.chainRestart(entry, entry.turnPromise, text)
      this.resetIdleTimer(conversationId)
      return true
    }

    if (entry.abort && entry.parked) {
      // A restart is already queued behind the OLD turn's settlement (see
      // below) -- `entry.parked` stays true and `entry.abort` stays the old
      // controller until that chain's `.finally()` runs, which is a window a
      // second sendUser() could otherwise race by chaining a THIRD start.
      if (entry.pendingClose) {
        slog('sendUser', conversationId, { status: 'rejected', reason: 'restart-already-pending' })
        return false
      }
      // No server-side cancel here (unlike interrupt()): a timer or subagent
      // that is genuinely still running should keep running, and
      // `entry.outstanding` survives so its eventual SYSTEM_MESSAGE still
      // resolves once the new turn is polling. `run()`'s own cursor capture
      // (the current trajectory length at send time) means any step that
      // landed between the watcher's last poll and this send is skipped --
      // an accepted v1 gap, not attempted here.
      slog('sendUser', conversationId, { status: 'restart-while-parked' })
      entry.pendingClose = true
      const priorTurn = entry.turnPromise
      entry.abort.abort()
      this.chainRestart(entry, priorTurn, text)
      this.resetIdleTimer(conversationId)
      return true
    }

    this.startTurn(entry, text)
    this.resetIdleTimer(conversationId)
    return true
  }

  /**
   * Queue a restart behind the settlement of the turn being replaced. Both
   * restart paths in `sendUser()` go through here so neither can drop the
   * user's prompt: `startTurn()` must run whether the prior turn resolved or
   * REJECTED, and a bare `.then()` skipped it entirely on a rejection --
   * silently losing the message and raising an unhandled rejection with it
   * (the prior turn's own `.catch()` had already reported the failure, so
   * there is nothing left to report here).
   */
  private chainRestart(
    entry: AntigravitySessionEntry,
    priorTurn: Promise<void> | null,
    text: string
  ): void {
    const ticket = { cancelled: false }
    entry.queuedRestart = ticket
    const settled = priorTurn ? priorTurn.catch(() => {}) : Promise.resolve()
    void settled.then(() => {
      if (entry.queuedRestart === ticket) entry.queuedRestart = null
      if (ticket.cancelled) {
        slog('restart-cancelled', entry.conversationId)
        return
      }
      this.startTurn(entry, text)
    })
  }

  /**
   * Start a fresh turn on `entry`: new controller, `turn:start`, drive it,
   * and close it exactly once. `entry.pendingClose` true means a parked
   * `sendUser()` already closed the OLD turn's visible bubble (via
   * `turn:waiting`), so this settlement must emit nothing -- the NEW turn
   * (started right after this promise resolves) closes itself in its own
   * right. Every other path -- plain completion, an `interrupt()`/`stop()`
   * abort, or `driveTurn()` quietly giving up on a max-wait deadline --
   * closes with exactly one `turn:end` here, using `controller.signal.aborted`
   * to pick the message.
   */
  private startTurn(entry: AntigravitySessionEntry, text: string): void {
    if (entry.dead) {
      slog('startTurn', entry.conversationId, { status: 'rejected', reason: 'dead' })
      return
    }
    const controller = new AbortController()
    entry.abort = controller
    entry.parked = false
    // The flag belongs to the turn being REPLACED, and that turn's settlement
    // handler normally clears it before this runs. When the prior turn had
    // already settled before `sendUser()` set it, nothing ever cleared it --
    // so THIS turn inherited it and swallowed its own `turn:end`, freezing the
    // streaming bubble for good. Whatever it meant, it cannot apply to a turn
    // that is only starting now.
    entry.pendingClose = false
    beginCascadeUsageTurn(entry.usage)
    // `entry.cascadeId` is undefined on a session's first turn (the cascade is
    // only established inside driveTurn() below) and populated from the second
    // turn onward — chat.ts's ingestStreamEvent() captures it here exactly
    // like every other brand's `sessionId`, so a reload after turn 2+ can
    // resume via ensureCascade()'s LoadTrajectory path instead of always
    // starting a fresh cascade.
    this.emit(entry, {
      type: 'turn:start',
      message: '',
      model: entry.model,
      sessionId: entry.cascadeId
    })

    entry.turnPromise = this.driveTurn(entry, text, controller.signal)
      .then(() => {
        if (entry.pendingClose) {
          entry.pendingClose = false
          return
        }
        const message = controller.signal.aborted ? 'interrupted' : ''
        this.emit(entry, { type: 'turn:end', message })
        slog('turn-end', entry.conversationId, { message })
      })
      .catch((err: unknown) => {
        this.abandonOutstanding(entry)
        if (entry.pendingClose) {
          entry.pendingClose = false
          return
        }
        if (controller.signal.aborted) {
          this.emit(entry, { type: 'turn:end', message: 'interrupted' })
          slog('turn-aborted', entry.conversationId)
        } else {
          const message = err instanceof Error ? err.message : String(err)
          this.emit(entry, { type: 'agent:error', message })
          slog('turn-error', entry.conversationId, { error: message })
        }
      })
      .finally(() => {
        if (entry.abort === controller) entry.abort = null
        try {
          this.resetIdleTimer(entry.conversationId)
        } catch (err) {
          slog('idle-timer-error', entry.conversationId, { error: String(err) })
        }
      })
  }

  /**
   * WS21-15: Antigravity only adds a turn's MCP tools to the model's tool list
   * on the NEXT turn, and Kleron issues a new server name per session, so the
   * first turn of every session (new or resumed cascade) would run without
   * Kleron's tools. Send a hidden message carrying the MCP config, wait for the
   * language server's first request to the bridge, then cancel before the
   * model generates. Best effort: any failure is logged and the real turn
   * proceeds. killBackgroundTasks is false so a resumed cascade's real
   * background work survives the cancel.
   */
  private async warmMcp(
    entry: AntigravitySessionEntry,
    params: {
      cascadeId: string
      modelKeyOrEnum: string
      mcpEndpoints: ReturnType<AntigravitySession['mcpEndpointsFor']>
      systemPrompt: string | undefined
      interactionMode: CascadeInteractionMode
    },
    signal: AbortSignal
  ): Promise<void> {
    const token = entry.mcpSessionToken
    if (entry.mcpWarmed || !token || params.mcpEndpoints.length === 0) return
    entry.mcpWarmed = true
    // Until the warm-up message is sent the server has not seen the MCP config,
    // so a failure or a Stop before that leaves the next turn to try again.
    let sent = false
    const startedAt = Date.now()
    slog('warmup-start', entry.conversationId, { cascadeId: params.cascadeId })
    try {
      // Where the warm-up's own steps will start, so the settle wait below
      // only looks at them (a resumed cascade already has a long history).
      const carried =
        entry.trajectoryCursor?.cascadeId === params.cascadeId ? entry.trajectoryCursor.cursor : 0
      const existing = await this.cascadeClient.getCascadeTrajectorySteps(
        params.cascadeId,
        carried,
        undefined,
        signal
      )
      const warmupStart = carried + (existing.steps?.length ?? 0)
      const connected = kleronMcpService.waitForFirstRequest(token, MCP_WARMUP_HANDSHAKE_TIMEOUT_MS)
      await this.cascadeClient.sendUserCascadeMessage(
        {
          cascadeId: params.cascadeId,
          text: MCP_WARMUP_TEXT,
          modelKeyOrEnum: params.modelKeyOrEnum,
          blocking: false,
          maxGeneratorInvocations: 1,
          userInteractionTimeoutSeconds: 60,
          toolOutputMaxBytes: 1000,
          mcpEndpoints: params.mcpEndpoints,
          systemPrompt: params.systemPrompt,
          interactionMode: params.interactionMode
        },
        undefined,
        signal
      )
      sent = true
      const handshake = await connected
      await this.cascadeClient.cancelInvocation(params.cascadeId, false, undefined, signal)
      // The server rejects the next send with "executor has not processed the
      // previous input yet" if it arrives before the cancelled warm-up input
      // is recorded (seen live 2026-09-25: the user's send 10 ms after the
      // cancel got an HTTP 500). Wait until the warm-up's steps exist and none
      // is still in flight.
      const { settled, cursor } = await this.waitForWarmupSettled(
        params.cascadeId,
        warmupStart,
        signal
      )
      // Keep a trajectoryId an earlier leg recorded: the warm-up can run on a
      // later turn (the first with MCP tools), and a resume leg needs the id.
      const prior = entry.trajectoryCursor
      this.rememberTrajectory(
        entry,
        params.cascadeId,
        { cursor },
        prior?.cascadeId === params.cascadeId ? prior.trajectoryId : undefined
      )
      slog('warmup-done', entry.conversationId, { ms: Date.now() - startedAt, handshake, settled })
    } catch (err) {
      if (!sent) entry.mcpWarmed = false
      if (signal.aborted) return
      slog('warmup-failed', entry.conversationId, {
        ms: Date.now() - startedAt,
        error: String(err)
      })
    }
  }

  /** Poll until the warm-up's steps (from `fromIndex`) exist and are all
   *  terminal, or give up after MCP_WARMUP_SETTLE_TIMEOUT_MS. */
  private async waitForWarmupSettled(
    cascadeId: string,
    fromIndex: number,
    signal: AbortSignal
  ): Promise<{ settled: boolean; cursor: number }> {
    const deadline = Date.now() + MCP_WARMUP_SETTLE_TIMEOUT_MS
    let observedCursor = fromIndex
    while (!signal.aborted) {
      const { steps = [] } = await this.cascadeClient.getCascadeTrajectorySteps(
        cascadeId,
        fromIndex,
        undefined,
        signal
      )
      observedCursor = fromIndex + steps.length
      if (steps.length > 0 && steps.every((s) => isTerminalStepStatus(s.status))) {
        return { settled: true, cursor: observedCursor }
      }
      if (Date.now() >= deadline) return { settled: false, cursor: observedCursor }
      await delay(MCP_WARMUP_SETTLE_POLL_MS, signal)
    }
    return { settled: false, cursor: observedCursor }
  }

  /**
   * Drive a turn end-to-end, including any number of park/resume cycles:
   * ensure/reattach the cascade, run the first leg, then -- as long as
   * background work is still outstanding and `backgroundWaitMaxSeconds` is
   * non-zero -- park and resume repeatedly until nothing is left outstanding.
   * Resolves normally (never throws) except when `ensureCascade` itself
   * throws (a genuine RPC failure) -- `consumeLeg`'s own `error` events don't
   * throw either. An abort mid-leg, a park that never resumes, and a max-wait
   * give-up all just `return`; `startTurn()`'s `.then()` is what closes the
   * visible turn in every one of those cases.
   */
  private async driveTurn(
    entry: AntigravitySessionEntry,
    initialText: string,
    signal: AbortSignal
  ): Promise<void> {
    // A Stop's server-side stop may still be in flight. Sending first would
    // let it land afterwards and cancel this turn instead (code review, WS21-26).
    if (entry.stopping) {
      const stopping = entry.stopping
      await stopping
      if (entry.stopping === stopping) entry.stopping = null
    }
    const previousCascadeId = entry.cascadeId
    const { cascadeId, resumed } = await this.cascadeClient.ensureCascade({
      workspacePath: entry.cwd,
      modelKeyOrEnum: entry.model,
      persistedCascadeId: entry.cascadeId,
      abortSignal: signal
    })
    entry.cascadeId = cascadeId
    slog('cascade-ready', entry.conversationId, { cascadeId, resumed })

    if (previousCascadeId && !resumed && entry.outstanding.size > 0) {
      this.abandonOutstanding(entry)
    }

    const pendingCalls = new Map<string, PendingToolCall>()

    // Read fresh per turn so a setPermissionMode() call between turns takes
    // effect on the next one without touching an in-flight turn. The
    // no-handler `this.cascadeProtocol` is reused byte-for-byte in
    // 'auto-allow' mode -- today's only live-run configuration -- so that
    // path is unchanged. 'ask' mode builds a fresh (stateless, cheap per the
    // class's own header) protocol instance with a handler closed over THIS
    // turn's `pendingCalls`, since the handler is bound at construction time.
    // The SAME instance (and its `pendingCalls` closure) is reused for every
    // resume() of this turn below -- a fresh 'ask' instance per resume would
    // lose that closure and break the interaction handler's join back to the
    // announcing tool call.
    const interactionMode = entry.interactionMode
    const protocol =
      interactionMode === 'ask'
        ? new AntigravityCascadeProtocol({
            ...this.protocolOptions(),
            interactionHandler: this.buildInteractionHandler(entry, pendingCalls)
          })
        : this.cascadeProtocol

    const commonTurnParams = {
      cascadeId,
      modelKeyOrEnum: entry.model,
      mcpEndpoints: this.mcpEndpointsFor(entry),
      systemPrompt: this.buildSystemPrompt(entry),
      interactionMode,
      // Only load-bearing in 'ask' mode: the server abandons a WAITING step
      // once this elapses, so it must cover the same human-response window
      // as the broker's own wait() timeout, not the short probe placeholder.
      // Add a 30s buffer so the server-side timeout does not race Kleron's broker.
      userInteractionTimeoutSeconds:
        interactionMode === 'ask' ? interactionTimeoutMinutes() * 60 + 30 : undefined,
      timeoutMs: this.turnTimeoutMs(),
      abortSignal: signal
    }

    await this.warmMcp(
      entry,
      {
        cascadeId,
        modelKeyOrEnum: entry.model,
        mcpEndpoints: commonTurnParams.mcpEndpoints,
        systemPrompt: commonTurnParams.systemPrompt,
        interactionMode
      },
      signal
    )
    if (signal.aborted) return

    // Only reusable against the cascade it was measured on -- a fresh cascade
    // restarts the trajectory, and a stale hint would undercount its steps.
    const carried =
      entry.trajectoryCursor?.cascadeId === cascadeId ? entry.trajectoryCursor : undefined

    let leg = await this.consumeLeg(
      entry,
      protocol.run({
        ...commonTurnParams,
        userMessage: initialText,
        ...(carried ? { cursorHint: carried.cursor } : {})
      }),
      pendingCalls,
      signal
    )
    if (leg === null) return // aborted before a terminal step
    this.rememberTrajectory(entry, cascadeId, leg, carried?.trajectoryId)

    while (true) {
      const maxAgeMs = this.backgroundWaitMaxSeconds() * 1000
      if (maxAgeMs === 0) return
      // Drop tasks already past their wait (a long-lived daemon) so they cannot park this turn.
      this.abandonOutstanding(entry, (task) => Date.now() - task.startedAt >= maxAgeMs)
      if (entry.outstanding.size === 0) return

      entry.parked = true
      const parkResult = await this.waitForBackgroundTasks(entry, cascadeId, leg.cursor, signal)
      entry.parked = false
      if (parkResult !== 'resumed') return // 'aborted' or 'gave-up'

      const resumeTrajectoryId = entry.trajectoryCursor?.trajectoryId
      leg = await this.consumeLeg(
        entry,
        protocol.resume({
          ...commonTurnParams,
          cursor: leg.cursor,
          ...(resumeTrajectoryId ? { trajectoryId: resumeTrajectoryId } : {})
        }),
        pendingCalls,
        signal
      )
      if (leg === null) return
      this.rememberTrajectory(entry, cascadeId, leg, resumeTrajectoryId)
    }
  }

  /** Carry a completed leg's cursor (and trajectoryId, if one was ever seen)
   *  forward to the next leg and the next turn. */
  private rememberTrajectory(
    entry: AntigravitySessionEntry,
    cascadeId: string,
    leg: CascadeLegEnd,
    priorTrajectoryId: string | undefined
  ): void {
    const trajectoryId = leg.trajectoryId ?? priorTrajectoryId
    entry.trajectoryCursor = {
      cascadeId,
      cursor: leg.cursor,
      ...(trajectoryId ? { trajectoryId } : {})
    }
  }

  /**
   * Stream one leg (a `run()` or a `resume()`) through the shared event
   * handler until its `complete` event or an abort. Returns the cursor
   * `complete` reported, or null when the leg ended without one (abort mid-
   * flight -- `protocol.run()`/`resume()` end their generator silently on an
   * aborted signal, never throwing, per their own contract).
   */
  private async consumeLeg(
    entry: AntigravitySessionEntry,
    gen: AsyncGenerator<CascadeProtocolEvent>,
    pendingCalls: Map<string, PendingToolCall>,
    signal: AbortSignal
  ): Promise<CascadeLegEnd | null> {
    for await (const ev of gen) {
      if (signal.aborted) return null
      if (ev.type === 'complete') {
        return { cursor: ev.cursor, ...(ev.trajectoryId ? { trajectoryId: ev.trajectoryId } : {}) }
      }
      this.handleProtocolEvent(entry, ev, pendingCalls)
      const outside = ev.type === 'tool_call' ? this.outsideWrite(entry, ev.name, ev.args) : null
      if (outside && ev.type === 'tool_call') {
        await this.refuseOutsideWrite(entry, outside, ev.id)
        return null
      }
    }
    return null
  }

  /**
   * WS21-39: the first path a tool call wrote outside this chat's roots, or
   * null. Cascade's file tools are never gated, in any interaction mode
   * (PROTOCOL.md, "Write scope in chat"), so this runs once the write has
   * landed. The roots are the session's folder (a worktree chat's worktree)
   * and the conversation's own Antigravity folder, where the server keeps its
   * scratch files and plans.
   */
  private outsideWrite(
    entry: AntigravitySessionEntry,
    toolName: string,
    args: Record<string, unknown> | undefined
  ): string | null {
    const roots = [entry.cwd]
    if (entry.cascadeId) {
      roots.push(path.join(os.homedir(), '.gemini', 'antigravity', 'brain', entry.cascadeId))
    }
    return findOutsideRootsWrite(roots, toolName, args)
  }

  /**
   * Stop the turn, and any subagents, then undo the write, as delegates do
   * (`writeGuard.ts`). The undo only applies while the file is still exactly
   * what Gemini wrote.
   */
  private async refuseOutsideWrite(
    entry: AntigravitySessionEntry,
    target: string,
    callId: string
  ): Promise<void> {
    const cascadeId = entry.cascadeId
    this.abandonOutstanding(entry)
    let outcome = 'It was not undone: the conversation could not be read back.'
    if (cascadeId) {
      await this.stopCascade(entry, cascadeId)
      outcome = await revertEscapedWrite(this.cascadeClient, cascadeId, callId)
    }
    console.warn(
      `[policy] refuse-write brand=antigravity conversation=${entry.conversationId} ` +
        `${JSON.stringify(target)} — chat write outside the workspace; the turn was stopped. ${outcome}`
    )
    // A warning, not `agent:error`: the renderer ends the whole session on an
    // error, and this only stops the turn. The turn then closes normally.
    this.emit(entry, {
      type: 'agent:warning',
      message:
        `Stopped: Gemini wrote a file outside this project (${target}), which Kleron does not ` +
        `allow. ${outcome}`
    })
  }

  /**
   * Park on outstanding background work: emit `turn:waiting` (the visible
   * turn's closing event for this leg), then plain-poll
   * `getCascadeTrajectorySteps` from `cursor` -- deliberately NOT through
   * this protocol's stall watchdog, which would nudge (inject a user
   * message into) a cascade that is legitimately idle, waiting on a timer or
   * a subagent. Resolves 'resumed' the moment any new step lands (the
   * caller's `resume()` re-fetches from the same cursor and does the real
   * mapping), 'aborted' on `interrupt()`/`stop()`/a parked-restart
   * `sendUser()`, or 'gave-up' once `backgroundWaitMaxSeconds` elapses with
   * nothing ever reporting back -- in which case every outstanding task is
   * marked abandoned here so the waiting UI clears (see `abandonOutstanding`).
   * A transient poll error is logged and retried up to the same deadline,
   * not surfaced as `agent:error` -- one failed poll is not the turn failing.
   */
  private async waitForBackgroundTasks(
    entry: AntigravitySessionEntry,
    cascadeId: string,
    cursor: number,
    signal: AbortSignal
  ): Promise<'resumed' | 'aborted' | 'gave-up'> {
    const pendingTasks = [...entry.outstanding.values()]
    this.emit(entry, {
      type: 'turn:waiting',
      message:
        pendingTasks.length === 1
          ? 'Waiting on 1 background task'
          : `Waiting on ${pendingTasks.length} background tasks`,
      pendingTaskCount: pendingTasks.length,
      pendingTasks
    })
    slog('parked', entry.conversationId, { pendingTaskCount: pendingTasks.length, cursor })

    // Each task is given up on by its OWN age, not by how long this park has
    // lasted: a daemon (a dev server) never reports back, and a per-park
    // deadline would re-park every later turn for the full wait again.
    const maxAgeMs = this.backgroundWaitMaxSeconds() * 1000
    let consecutivePollErrors = 0
    const MAX_CONSECUTIVE_PARK_POLL_ERRORS = 5
    while (true) {
      if (signal.aborted) return 'aborted'
      await delay(this.parkPollIntervalMs, signal)
      if (signal.aborted) return 'aborted'
      this.abandonOutstanding(entry, (task) => Date.now() - task.startedAt >= maxAgeMs)
      if (entry.outstanding.size === 0) {
        slog('background-wait-timeout', entry.conversationId, {})
        return 'gave-up'
      }

      let resp
      try {
        resp = await this.cascadeClient.getCascadeTrajectorySteps(
          cascadeId,
          cursor,
          undefined,
          signal
        )
        consecutivePollErrors = 0
      } catch (err) {
        if (signal.aborted) return 'aborted'
        consecutivePollErrors++
        slog('park-poll-error', entry.conversationId, { error: String(err), consecutivePollErrors })
        if (consecutivePollErrors >= MAX_CONSECUTIVE_PARK_POLL_ERRORS) {
          slog('park-poll-errors-exhausted', entry.conversationId, { consecutivePollErrors })
          this.abandonOutstanding(entry)
          return 'gave-up'
        }
        continue
      }
      if ((resp.steps?.length ?? 0) > 0) {
        // `ensureResumeMessage` (renderer) opens a fresh bubble on an
        // unprompted turn:start -- this is exactly that: nobody sent a
        // message, the server woke the model up on its own.
        beginCascadeUsageTurn(entry.usage)
        this.emit(entry, {
          type: 'turn:start',
          message: '',
          model: entry.model,
          sessionId: cascadeId
        })
        return 'resumed'
      }
    }
  }

  /** Every case that ends a turn's background wait without a real answer --
   *  a max-wait deadline, `interrupt()`, or `stop()` -- clears `outstanding`
   *  the same way: mark each task abandoned (Kleron stopped waiting on it,
   *  which is not the same as the task having failed) so the waiting UI
   *  clears, without touching `knownChildren` (a late report from one of
   *  these still resolves via that map, same as any other second report). */
  /** Record a child in the retention map, evicting the oldest past the cap. */
  private rememberChild(entry: AntigravitySessionEntry, task: BackgroundTask): void {
    entry.knownChildren.set(task.id, task)
    while (entry.knownChildren.size > MAX_KNOWN_CHILDREN) {
      const oldest = entry.knownChildren.keys().next()
      if (oldest.done) break
      entry.knownChildren.delete(oldest.value)
    }
  }

  private abandonOutstanding(
    entry: AntigravitySessionEntry,
    only: (task: BackgroundTask) => boolean = () => true
  ): void {
    for (const task of [...entry.outstanding.values()]) {
      if (!only(task)) continue
      const abandoned: BackgroundTask = { ...task, status: 'abandoned', finishedAt: Date.now() }
      this.emit(entry, {
        type: 'agent:task-done',
        message: abandoned.label,
        backgroundTask: abandoned
      })
      entry.outstanding.delete(task.id)
    }
  }

  /**
   * Per-event handling shared by every leg (`run()` and every `resume()`) of
   * `driveTurn()`. `'complete'` never reaches here -- `consumeLeg()` handles
   * it directly, since it needs the cursor.
   */
  private handleProtocolEvent(
    entry: AntigravitySessionEntry,
    ev: CascadeProtocolEvent,
    pendingCalls: Map<string, PendingToolCall>
  ): void {
    if (ev.type === 'tool_call') {
      pendingCalls.set(ev.id, { id: ev.id, name: ev.name, args: ev.args })
      this.emit(entry, {
        type: eventTypeFor(ev.name),
        toolName: ev.name,
        toolInput: ev.args,
        callId: ev.id,
        message: describeToolCall(ev.name, ev.args)
      })
    } else if (ev.type === 'tool_result') {
      const pending = pendingCalls.get(ev.id)
      // A missing announce entry is no longer a reason to drop the result: the
      // renderer joins tool cards by `callId`, so the card exists whether or
      // not THIS leg saw the announcing call. Returning early here left those
      // cards spinning forever -- routine after a resume, whose `pendingCalls`
      // never saw the prior leg's announcements.
      if (!pending) {
        slog('tool-result-unannounced', entry.conversationId, { callId: ev.id, toolName: ev.name })
      }
      if (CASCADE_FILE_EDIT_TOOLS.has(ev.name)) {
        const path = cascadePathArgs(pending?.args)[0]
        if (path) {
          slog('edit-snapshot', entry.conversationId, { path })
        }
      }
      this.emit(entry, {
        type: 'agent:tool-result',
        callId: ev.id,
        ...clipToolResult(ev.result),
        isError: false,
        message: ev.description ?? 'Tool result'
      })
      // invoke_subagent's own announced args (Subagents[].Role/Prompt/Model)
      // are still needed by the subagents_spawned event that follows this
      // one in the same stream -- see onSubagentsSpawned, which deletes this
      // entry once it has consumed them. A run_command's CommandLine is kept
      // the same way for background_task_started, which also follows its
      // tool_result: deleting it here left Stop matching on the server's
      // description of the command instead of the command itself.
      if (ev.name !== 'invoke_subagent' && ev.name !== 'run_command') pendingCalls.delete(ev.id)
    } else if (ev.type === 'tool_error') {
      this.emit(entry, {
        type: 'agent:tool-result',
        callId: ev.id,
        ...clipToolResult(ev.error),
        isError: true,
        message: ev.description ?? 'Tool error'
      })
      pendingCalls.delete(ev.id)
    } else if (ev.type === 'text') {
      // Passed through as it arrives. Text streams in pieces now, and a piece
      // can be only the space or line break between two words or table cells.
      // The "(model returned no text)" stand-in that used to replace a blank
      // event dates from whole-step text, and landed mid-sentence in the reply.
      if (ev.content.length > 0) {
        this.emit(entry, { type: 'agent:reasoning', message: '', content: ev.content })
      }
    } else if (ev.type === 'thinking') {
      // Streamed reasoning (WS21-30), rendered the way Kiro's thought chunks are.
      this.emit(entry, { type: 'agent:thinking', message: '', content: ev.content })
    } else if (ev.type === 'usage') {
      this.onUsage(entry, ev.usage)
    } else if (ev.type === 'context_window') {
      this.emit(entry, {
        type: 'agent:usage',
        message: '',
        usageSource: 'antigravity',
        model: entry.model,
        ...setCascadeContextWindow(entry.usage, ev.contextWindow)
      })
    } else if (ev.type === 'stall_nudge') {
      slog('stall-nudge', entry.conversationId, { idleMs: ev.idleMs, attempt: ev.attempt })
    } else if (ev.type === 'error') {
      if (ev.fatal !== false) {
        this.abandonOutstanding(entry)
        this.emit(entry, { type: 'agent:error', message: ev.error })
        slog('protocol-fatal-error', entry.conversationId, { error: ev.error })
      } else {
        this.emit(entry, {
          type: 'agent:reasoning',
          message: '',
          content: ev.error
        })
        slog('protocol-nonfatal-error', entry.conversationId, { error: ev.error })
      }
    } else if (ev.type === 'background_task_started') {
      this.onBackgroundTaskStarted(entry, ev, pendingCalls)
    } else if (ev.type === 'subagents_spawned') {
      this.onSubagentsSpawned(entry, ev, pendingCalls)
    } else if (ev.type === 'system_message') {
      this.onSystemMessage(entry, ev)
    }
  }

  /**
   * One model call's tokens. The context limit prefers the model that actually
   * served the call (its enum rides on the usage) over the session's chosen
   * key, which can fall back to the default when it ages out of the catalog.
   */
  private onUsage(entry: AntigravitySessionEntry, usage: CascadeStepUsage): void {
    const contextLimit =
      (usage.model ? this.server.contextWindowSync(usage.model) : undefined) ??
      this.server.contextWindowSync(entry.model)
    const fields = accumulateCascadeUsage(entry.usage, usage, contextLimit)
    if (!fields) return
    this.emit(entry, {
      type: 'agent:usage',
      message: '',
      usageSource: 'antigravity',
      model: entry.model,
      ...fields
    })
  }

  /**
   * A `schedule` timer or a backgrounded `run_command` launched. `taskType`
   * is an open string set (see `backgroundTaskIcon.ts` in the renderer,
   * which this deliberately does not edit) -- `'local_bash'` for anything
   * that isn't `schedule` picks up that file's terminal icon (a backgrounded
   * shell command reads like one), while `'timer'` falls through to its
   * default clock icon, which already reads correctly for a `schedule` wait.
   */
  private onBackgroundTaskStarted(
    entry: AntigravitySessionEntry,
    ev: Extract<CascadeProtocolEvent, { type: 'background_task_started' }>,
    pendingCalls: Map<string, PendingToolCall>
  ): void {
    const task: BackgroundTask = {
      id: ev.taskId,
      toolUseId: ev.toolCallId,
      taskType: ev.toolName === 'schedule' ? 'timer' : 'local_bash',
      label: ev.description ?? ev.toolName,
      startedAt: Date.now(),
      status: 'running'
    }
    entry.outstanding.set(task.id, task)
    const announced = pendingCalls.get(ev.toolCallId)
    // Prefer the tool call's exact CommandLine argument over the server's model-authored description.
    const commandLine =
      ev.toolName === 'run_command' &&
      typeof announced?.args?.CommandLine === 'string' &&
      announced.args.CommandLine.length > 0
        ? announced.args.CommandLine
        : ev.commandLine
    pendingCalls.delete(ev.toolCallId)
    if (commandLine) {
      entry.taskCommands.set(task.id, {
        commandLine,
        isDaemon: ev.isDaemon === true,
        startedAt: task.startedAt
      })
    }
    this.emit(entry, { type: 'agent:task-started', message: task.label, backgroundTask: task })
    slog('background-task-started', entry.conversationId, {
      taskId: task.id,
      toolName: ev.toolName
    })
  }

  /**
   * One or more native `invoke_subagent` children spawned. role/prompt/model
   * come from the typed event first, else from the announcing tool call's own
   * (still-retained, see handleProtocolEvent) arguments -- see
   * `extractAnnouncedSubagentSpecs`.
   */
  private onSubagentsSpawned(
    entry: AntigravitySessionEntry,
    ev: Extract<CascadeProtocolEvent, { type: 'subagents_spawned' }>,
    pendingCalls: Map<string, PendingToolCall>
  ): void {
    const announced = pendingCalls.get(ev.toolCallId)
    const specs = extractAnnouncedSubagentSpecs(announced?.args)
    ev.children.forEach((child, i) => {
      const spec = specs[i]
      const role = child.role ?? spec?.role
      const prompt = child.prompt ?? spec?.prompt
      const rawModel = child.model ?? spec?.model
      const model = rawModel
        ? (AntigravityServerManager.shared().resolveDisplayNameSync(rawModel) ?? rawModel)
        : undefined
      const task: BackgroundTask = {
        id: child.conversationId,
        toolUseId: ev.toolCallId,
        taskType: 'subagent',
        label: role ?? 'Subagent',
        startedAt: Date.now(),
        status: 'running',
        subagent: {
          source: 'antigravity-native',
          ...(prompt ? { prompt } : {}),
          ...(role ? { role } : {}),
          ...(model ? { model } : {})
        }
      }
      entry.outstanding.set(task.id, task)
      this.rememberChild(entry, task)
      this.emit(entry, { type: 'agent:task-started', message: task.label, backgroundTask: task })
    })
    pendingCalls.delete(ev.toolCallId)
    slog('subagents-spawned', entry.conversationId, {
      toolCallId: ev.toolCallId,
      count: ev.children.length
    })
  }

  /**
   * A background task/child cascade reported back mid-turn or between turns.
   * `sender` is matched first against `outstanding` (the common case), then
   * against `knownChildren` for a child reporting a SECOND time after its
   * first report already resolved and cleared it -- see that field's own
   * header. An unrecognised sender is logged and otherwise ignored: nothing
   * in Kleron is tracking it, so there is nothing to resolve.
   */
  private onSystemMessage(
    entry: AntigravitySessionEntry,
    ev: Extract<CascadeProtocolEvent, { type: 'system_message' }>
  ): void {
    const sender = ev.sender
    if (!sender) {
      slog('system-message-no-sender', entry.conversationId, { content: ev.content.slice(0, 200) })
      return
    }
    if (sender === 'system') {
      slog('system-notice', entry.conversationId, { content: ev.content.slice(0, 200) })
      return
    }
    const base = entry.outstanding.get(sender) ?? entry.knownChildren.get(sender)
    if (!base) {
      slog('system-message-unknown-sender', entry.conversationId, { sender })
      return
    }
    const isSubagent = base.subagent != null || entry.knownChildren.has(sender)
    const task: BackgroundTask = {
      ...base,
      status: 'done',
      finishedAt: Date.now(),
      ...(isSubagent
        ? {
            subagent: {
              source: 'antigravity-native',
              ...base.subagent,
              result: ev.content
            }
          }
        : {})
    }
    entry.outstanding.delete(sender)
    entry.taskCommands.delete(sender)
    if (isSubagent) this.rememberChild(entry, task)
    this.emit(entry, { type: 'agent:task-done', message: task.label, backgroundTask: task })
    slog('system-message-task-done', entry.conversationId, { sender, isSubagent })
  }

  /**
   * Cascade keeps generating server-side unless told to stop. Cleans up any
   * outstanding background work regardless of whether the turn was parked --
   * `cancelInvocation`'s own `killBackgroundTasks` defaults to true, so the
   * server is about to kill those tasks anyway; marking them abandoned here
   * just keeps the client-side waiting UI honest about it. Closes with exactly one
   * `turn:end('interrupted')` via `startTurn()`'s own `.then()` (it checks
   * `controller.signal.aborted`), whether the turn was parked or not.
   */
  interrupt(conversationId: string, opts?: { endCommands?: boolean }): void {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) return
    slog('interrupt', conversationId, { endCommands: opts?.endCommands === true })
    // Cancel any tool-permission card awaiting the user on a Kleron MCP tool
    // call before aborting — otherwise a live question card outlives the turn.
    kleronMcpInteractionBroker.cancelByConversation(conversationId, 'Interrupted')
    // Only the user's own Stop ends commands. Pushing a queued message also
    // interrupts, and must not kill a build the turn just started.
    const commands = opts?.endCommands ? this.takeTaskCommands(entry) : null
    const stoppedTurn = entry.turnPromise
    // A send queued behind the turn being replaced has not started, and Stop
    // means it never does. That turn is closing for itself again, so its
    // settlement emits the `turn:end` the queued one would have owned. Only
    // the user's own Stop does this (it is the one that ends commands): a
    // pushed message interrupts too, and cancelling here would drop the send
    // already queued without a word. That push is refused by sendUser instead.
    if (entry.queuedRestart && opts?.endCommands) {
      entry.queuedRestart.cancelled = true
      entry.queuedRestart = null
      entry.pendingClose = false
    }
    this.abandonOutstanding(entry)
    entry.abort?.abort()
    if (entry.cascadeId) entry.stopping = this.stopCascade(entry, entry.cascadeId)
    if (commands) void this.endCommands(entry, commands, stoppedTurn)
  }

  /**
   * Every tracked command, split into the ones Stop ends and the daemons (a
   * dev server) it leaves running. All are dropped from `taskCommands`: the
   * turn that waited on them is over, so each is reported once.
   */
  private takeTaskCommands(entry: AntigravitySessionEntry): {
    end: TaskCommand[]
    leftRunning: TaskCommand[]
  } {
    const end: TaskCommand[] = []
    const leftRunning: TaskCommand[] = []
    for (const [taskId, command] of entry.taskCommands) {
      ;(command.isDaemon ? leftRunning : end).push({ taskId, ...command })
    }
    entry.taskCommands.clear()
    return { end, leftRunning }
  }

  /**
   * WS21-37: the server never ends a backgrounded command, so Kleron finds the
   * process under the language server by its command line and ends it. Says
   * what happened in the chat once the stopped turn has settled.
   */
  private async endCommands(
    entry: AntigravitySessionEntry,
    commands: { end: TaskCommand[]; leftRunning: TaskCommand[] },
    stoppedTurn: Promise<void> | null,
    opts?: { notify?: boolean }
  ): Promise<void> {
    const notify = opts?.notify ?? true
    if (commands.end.length === 0 && (!notify || commands.leftRunning.length === 0)) return
    const serverPid = AntigravityServerManager.shared().currentEndpoint()?.pid ?? 0
    const lines: string[] = []
    for (const command of commands.end) {
      const result = await endBackgroundCommand(serverPid, command.commandLine, command.startedAt)
      slog('end-command', entry.conversationId, {
        taskId: command.taskId,
        ended: result.ended.length,
        reason: result.reason
      })
      if (notify) {
        lines.push(
          result.ended.length > 0
            ? `Stopped the command \`${command.commandLine}\`.`
            : result.reason === NO_MATCH_REASON
              ? // Nothing under the server matches: it has almost always finished already.
                `The command \`${command.commandLine}\` had already finished.`
              : `The command \`${command.commandLine}\` may still be running: ${result.reason}.`
        )
      }
    }
    if (!notify) return
    for (const command of commands.leftRunning) {
      lines.push(
        `The command \`${command.commandLine}\` was left running, since Antigravity marked it ` +
          'as a long-running server.'
      )
    }
    await stoppedTurn?.catch(() => {})
    if (entry.dead) return
    this.notice(entry, lines.join('\n\n'))
  }

  /**
   * A line in the chat outside any turn. A parked or stopped turn's bubble is
   * already closed, so open one for the notice and close it again; a turn the
   * user has since started takes the line instead.
   */
  private notice(entry: AntigravitySessionEntry, text: string): void {
    const turnLive = entry.abort !== null && !entry.abort.signal.aborted
    if (!turnLive) {
      this.emit(entry, {
        type: 'turn:start',
        message: '',
        model: entry.model,
        sessionId: entry.cascadeId
      })
    }
    this.emit(entry, { type: 'agent:reasoning', message: '', content: text })
    if (!turnLive) this.emit(entry, { type: 'turn:end', message: '' })
  }

  /**
   * Server-side stop through the client's one stop path (generation, background
   * tasks and subagent cascades). [LIVE 2026-10-02, WS21-24 E4] the
   * conversation still takes the next turn, and an OS process a command
   * already started keeps running (WS21-37).
   */
  private async stopCascade(entry: AntigravitySessionEntry, cascadeId: string): Promise<void> {
    try {
      const { stopped } = await this.cascadeClient.stopCascade(cascadeId)
      slog('stop-cascade', entry.conversationId, { stopped: stopped.length })
    } catch (err) {
      slog('stop-cascade-failed', entry.conversationId, { error: String(err) })
    }
  }

  /**
   * Real as of the live interaction-mode probe (PROTOCOL.md) -- previously a
   * no-op stub that always returned true without recording anything. Only
   * affects the NEXT turn: `runTurn()` reads `entry.interactionMode` fresh
   * each call, so a mode change never touches an in-flight turn.
   */
  setPermissionMode(conversationId: string, mode: ClaudePermissionMode): boolean {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) {
      slog('setPermissionMode', conversationId, { status: 'rejected', mode })
      return false
    }
    entry.interactionMode = toInteractionMode(mode)
    slog('setPermissionMode', conversationId, { mode, interactionMode: entry.interactionMode })
    return true
  }

  /**
   * Native Cascade tool permission prompts (interactionMode: 'ask', see
   * buildInteractionHandler above) reuse the Kleron MCP broker -- their
   * `kleron-mcp:`-prefixed requestIds are resolved directly by
   * `claudeStreamIpc` (-> `kleronMcpInteractionBroker.resolve`), never
   * reaching this facade method. Kleron's own bridged MCP tools
   * (kleron_ask_user etc.) route the same way. Returning false flags an
   * unexpected direct call.
   */
  respondToPermission(): boolean {
    return false
  }

  stop(conversationId: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry) return
    slog('stop', conversationId, { lifetimeMs: Date.now() - entry.startedAt })
    entry.dead = true
    this.clearIdleTimer(entry)
    kleronMcpInteractionBroker.cancelByConversation(conversationId, 'Session ended')
    // Commands are left running here unless `antigravity.endCommandsOnClose` is on:
    // the idle timer and a session restart (a model switch) also end up in stop(),
    // and neither should kill a dev server or a build the user asked for by default.
    // Only the user's Stop ends commands unconditionally (see `interrupt`).
    const commands = this.endCommandsOnClose() ? this.takeTaskCommands(entry) : null
    this.abandonOutstanding(entry)
    if (entry.abort) {
      entry.pendingClose = true
      entry.abort.abort()
    }
    if (entry.cascadeId) void this.stopCascade(entry, entry.cascadeId)
    if (commands) void this.endCommands(entry, commands, null, { notify: false })
    // Session end: revoke the bridge AND drop per-conversation tool state
    // (bound card, task counter, preview grants, delegate jobs), like http-agentic.
    kleronMcpService.revokeByConversation(conversationId)
    this.sessions.delete(conversationId)
    this.emit(entry, { type: 'agent:complete', message: 'Session ended' })
    broadcast('terminal:exit', { id: entry.terminalId, exitCode: 0 })
  }

  isAlive(conversationId: string): boolean {
    const entry = this.sessions.get(conversationId)
    return !!entry && !entry.dead
  }

  /** The persisted cascade id — the resume anchor for a later turn. */
  getSessionId(conversationId: string): string | undefined {
    return this.sessions.get(conversationId)?.cascadeId
  }

  stopAll(): void {
    for (const conversationId of Array.from(this.sessions.keys())) {
      this.stop(conversationId)
    }
  }

  private emit(
    entry: AntigravitySessionEntry,
    partial: Omit<StreamEvent, 'agentId' | 'timestamp'>
  ): void {
    const event: StreamEvent = {
      ...partial,
      agentId: entry.terminalId,
      agentLabel: partial.agentLabel ?? entry.agentLabel,
      timestamp: Date.now()
    }
    broadcast('parser:event', [event])
  }

  private resetIdleTimer(conversationId: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) return
    this.clearIdleTimer(entry)

    const timeoutMinutes = this.idleTimeoutMinutes()
    const timeoutMs = timeoutMinutes * 60 * 1000

    entry.idleTimer = setTimeout(() => {
      // Don't kill the session while a blocking MCP interaction (a question /
      // approval card on one of Kleron's own tools) is awaiting the user —
      // Cascade is legitimately quiet then. Re-arm and wait for the answer.
      if (kleronMcpInteractionBroker.hasPendingFor(conversationId)) {
        this.resetIdleTimer(conversationId)
        return
      }
      // Parked on background work (a Cascade timer/backgrounded command/
      // native subagent) is silent by design -- the watcher's own poll loop
      // in `waitForBackgroundTasks()`, not stdout, is what notices
      // completion. Re-arm rather than reap; `backgroundWaitMaxSeconds` is
      // what bounds this, not the idle timer (mirrors
      // ClaudeStreamSession.resetIdleTimer's own pending-background-tasks
      // branch).
      if (entry.parked) {
        slog('idle-timeout-deferred', conversationId, {
          timeoutMinutes,
          reason: 'parked-on-background-tasks'
        })
        this.resetIdleTimer(conversationId)
        return
      }
      // A turn still running is not idle either. The timer is only re-armed
      // when a turn starts or settles, so one that outlasts the timeout (a long
      // foreground command, a long tool loop) used to be stopped mid-flight.
      // The turn's own stall watchdog and timeouts are what bound it.
      // A stopped turn counts too until it settles: its controller is only
      // cleared in `startTurn()`'s `.finally()`, which re-arms this timer.
      // Stopping it mid-unwind swallowed the turn's `turn:end('interrupted')`.
      if (entry.abort !== null) {
        slog('idle-timeout-deferred', conversationId, { timeoutMinutes, reason: 'turn-in-flight' })
        this.resetIdleTimer(conversationId)
        return
      }
      slog('idle-timeout', conversationId, { timeoutMinutes })
      broadcast('stream:idle-end', { conversationId, terminalId: entry.terminalId })
      this.stop(conversationId)
    }, timeoutMs)
    entry.idleTimer.unref?.()
  }

  private clearIdleTimer(entry: AntigravitySessionEntry): void {
    if (entry.idleTimer) {
      clearTimeout(entry.idleTimer)
      entry.idleTimer = null
    }
  }
}

export const antigravitySession = new AntigravitySession()
