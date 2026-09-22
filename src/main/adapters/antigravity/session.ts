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

import { settingsService } from '../../services/SettingsService'
import { resolveAgentCwd } from '../../util/resolveCwd'
import { broadcast } from '../../services/windowBroadcast'
import { kleronMcpService } from '../../services/KleronMcpService'
import { kleronMcpInteractionBroker } from '../../services/KleronMcpInteractionBroker'
import type {
  ClaudePermissionMode,
  PermissionDecision,
  StreamSessionStartOpts
} from '../../services/ClaudeStreamSession'
import type { StreamEvent } from '../../../shared/streamEvents'
import { AntigravityServerManager } from './AntigravityServerManager'
import { AntigravityCascadeClient, type CascadeInteractionMode } from './AntigravityCascadeClient'
import {
  AntigravityCascadeProtocol,
  type CascadeInteractionHandler
} from './AntigravityCascadeProtocol'
import { buildEditSnapshotFromCascadeToolResult } from './cascadeEditSnapshots'
import { buildAntigravitySystemPrompt, loadProjectRules } from './cascadeSystemPrompt'
import { applyAntigravityServerConfig } from './serverConfig'
import { DEFAULT_GEMINI_MODEL_KEY } from './models'
import type { McpEndpointInput } from './cascadeMcpConfig'
import type { DelegatorAssertiveness } from '../../../shared/settings/types'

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
  /** The endpoint's own URL, as issued — never reconstructed from parts. */
  mcpEndpointUrl: string | undefined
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
}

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
  const path = args.path ?? args.file_path ?? args.AbsolutePath
  if (typeof path === 'string') return `${toolName}: ${path}`
  if (typeof args.command === 'string') {
    const cmd = args.command
    return `${toolName}: ${cmd.length > 80 ? cmd.slice(0, 80) + '…' : cmd}`
  }
  return toolName
}

/** Cascade tool names that write file content — narrated as file-edit cards. */
const FILE_EDIT_TOOL_NAMES = new Set(['write_to_file', 'replace_file_content'])
/** Cascade tool names that run a shell command — narrated as shell-cmd cards. */
const SHELL_CMD_TOOL_NAMES = new Set(['run_command'])

function eventTypeFor(toolName: string): StreamEvent['type'] {
  if (FILE_EDIT_TOOL_NAMES.has(toolName)) return 'agent:file-edit'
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

export class AntigravitySession {
  private sessions = new Map<string, AntigravitySessionEntry>()
  private readonly server = AntigravityServerManager.shared()
  private readonly cascadeClient = new AntigravityCascadeClient(this.server)
  private readonly cascadeProtocol = new AntigravityCascadeProtocol({
    cascadeClient: this.cascadeClient
  })
  private configured = false

  /** Apply Kleron settings to the (singleton) server manager. Idempotent, cheap. */
  private applyServerConfig(): void {
    if (this.configured) return
    this.configured = true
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

  /** Same setting `KleronMcpService` uses for its own blocking interactions —
   *  one user-facing "how long may a permission card wait" knob for both. */
  private interactionTimeoutMinutes(): number {
    try {
      return settingsService.get('agents.mcp.interactionTimeoutMinutes')
    } catch {
      return 30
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
          terminalId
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
      mcpEndpointUrl,
      projectRules,
      interactionMode: 'auto-allow'
    }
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
      mcpServerName: entry.mcpServerName
    })
  }

  /**
   * Answer a `permission`-kind WAITING step (today: `run_command` -- see
   * PROTOCOL.md's interaction-modes section) by reusing the Kleron MCP
   * broker's blocking-interaction flow: the same `agent:permission-request`
   * card / `claudeStream:respondToPermission` round trip every other gated
   * tool call in Kleron already uses (mirrors
   * `HttpAgenticSession.requestDecision()`). [LIVE]: confirmed against a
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
    pendingCalls: Map<string, { id: string; name: string; args: Record<string, unknown> }>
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

      const requestId = kleronMcpInteractionBroker.nextRequestId()
      let pending: Promise<PermissionDecision>
      try {
        pending = kleronMcpInteractionBroker.wait({
          requestId,
          conversationId: entry.conversationId,
          // No real MCP session token backs this interaction (it answers a
          // native Cascade tool call, not a Kleron MCP one) -- the
          // conversationId is what cancellation keys on either way.
          sessionToken: entry.mcpSessionToken ?? entry.conversationId,
          toolName,
          timeoutMinutes: this.interactionTimeoutMinutes()
        })
      } catch {
        // Conversation already has a live interaction (e.g. a Kleron MCP
        // tool's own question card) -- decline rather than stack a second one.
        slog('interaction-busy', entry.conversationId, { toolName })
        return null
      }

      this.emit(entry, {
        type: 'agent:permission-request',
        message: describeToolCall(toolName, toolInput),
        permission: { requestId, toolName, toolInput }
      })

      let decision: PermissionDecision
      try {
        decision = await pending
      } catch (err) {
        broadcast('kleronMcp:interaction-cancelled', {
          conversationId: entry.conversationId,
          requestId
        })
        slog('interaction-failed', entry.conversationId, { toolName, error: String(err) })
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

  /** Run one Cascade turn: ensure/reattach the cascade, then stream its events. */
  sendUser(conversationId: string, text: string): boolean {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) {
      slog('sendUser', conversationId, { status: 'rejected', reason: 'dead-or-missing' })
      return false
    }
    if (entry.abort) {
      slog('sendUser', conversationId, { status: 'rejected', reason: 'turn-in-flight' })
      return false
    }

    const controller = new AbortController()
    entry.abort = controller
    // `entry.cascadeId` is undefined on a session's first turn (the cascade is
    // only established inside runTurn() below) and populated from the second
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

    this.runTurn(entry, text, controller.signal)
      .then(() => {
        this.emit(entry, { type: 'turn:end', message: '' })
        slog('turn-end', conversationId)
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) {
          this.emit(entry, { type: 'turn:end', message: 'interrupted' })
          slog('turn-aborted', conversationId)
        } else {
          const message = err instanceof Error ? err.message : String(err)
          this.emit(entry, { type: 'agent:error', message })
          slog('turn-error', conversationId, { error: message })
        }
      })
      .finally(() => {
        if (entry.abort === controller) entry.abort = null
        this.resetIdleTimer(conversationId)
      })

    this.resetIdleTimer(conversationId)
    return true
  }

  private async runTurn(
    entry: AntigravitySessionEntry,
    text: string,
    signal: AbortSignal
  ): Promise<void> {
    const { cascadeId, resumed } = await this.cascadeClient.ensureCascade({
      workspacePath: entry.cwd,
      modelKeyOrEnum: entry.model,
      persistedCascadeId: entry.cascadeId,
      abortSignal: signal
    })
    entry.cascadeId = cascadeId
    slog('cascade-ready', entry.conversationId, { cascadeId, resumed })

    const pendingCalls = new Map<
      string,
      { id: string; name: string; args: Record<string, unknown> }
    >()

    // Read fresh per turn so a setPermissionMode() call between turns takes
    // effect on the next one without touching an in-flight turn. The
    // no-handler `this.cascadeProtocol` is reused byte-for-byte in
    // 'auto-allow' mode -- today's only live-run configuration -- so that
    // path is unchanged. 'ask' mode builds a fresh (stateless, cheap per the
    // class's own header) protocol instance with a handler closed over THIS
    // turn's `pendingCalls`, since the handler is bound at construction time.
    const interactionMode = entry.interactionMode
    const protocol =
      interactionMode === 'ask'
        ? new AntigravityCascadeProtocol({
            cascadeClient: this.cascadeClient,
            interactionHandler: this.buildInteractionHandler(entry, pendingCalls)
          })
        : this.cascadeProtocol

    for await (const ev of protocol.run({
      cascadeId,
      modelKeyOrEnum: entry.model,
      userMessage: text,
      mcpEndpoints: this.mcpEndpointsFor(entry),
      systemPrompt: this.buildSystemPrompt(entry),
      interactionMode,
      // Only load-bearing in 'ask' mode: the server abandons a WAITING step
      // once this elapses, so it must cover the same human-response window
      // as the broker's own wait() timeout, not the short probe placeholder.
      userInteractionTimeoutSeconds:
        interactionMode === 'ask' ? this.interactionTimeoutMinutes() * 60 : undefined,
      timeoutMs: this.turnTimeoutMs(),
      abortSignal: signal
    })) {
      if (signal.aborted) break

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
        if (!pending) continue // no announce chunk to attribute this to
        const snapshot = buildEditSnapshotFromCascadeToolResult(ev.name, ev.result)
        if (snapshot) {
          slog('edit-snapshot', entry.conversationId, { path: snapshot.path })
        }
        this.emit(entry, {
          type: 'agent:tool-result',
          callId: ev.id,
          content: ev.result.slice(0, 2000),
          isError: false,
          message: ev.description ?? 'Tool result'
        })
        pendingCalls.delete(ev.id)
      } else if (ev.type === 'tool_error') {
        this.emit(entry, {
          type: 'agent:tool-result',
          callId: ev.id,
          content: ev.error,
          isError: true,
          message: ev.description ?? 'Tool error'
        })
        pendingCalls.delete(ev.id)
      } else if (ev.type === 'text') {
        this.emit(entry, {
          type: 'agent:reasoning',
          message: '',
          content: ev.content.trim().length === 0 ? '(model returned no text)' : ev.content
        })
      } else if (ev.type === 'stall_nudge') {
        slog('stall-nudge', entry.conversationId, { idleMs: ev.idleMs, attempt: ev.attempt })
      } else if (ev.type === 'error') {
        this.emit(entry, { type: 'agent:error', message: ev.error })
      }
      // 'complete' needs no per-event emission — sendUser's .then() closes the turn.
    }
  }

  /** Cascade keeps generating server-side unless told to stop. */
  interrupt(conversationId: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) return
    slog('interrupt', conversationId)
    // Cancel any tool-permission card awaiting the user on a Kleron MCP tool
    // call before aborting — otherwise a live question card outlives the turn.
    kleronMcpInteractionBroker.cancelByConversation(conversationId, 'Interrupted')
    entry.abort?.abort()
    if (entry.cascadeId) {
      void this.cascadeClient.cancelInvocation(entry.cascadeId).catch(() => {})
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
    entry.abort?.abort()
    if (entry.cascadeId) {
      void this.cascadeClient.cancelInvocation(entry.cascadeId).catch(() => {})
    }
    if (entry.mcpSessionToken) kleronMcpService.revoke(entry.mcpSessionToken)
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

    const timeoutMinutes = settingsService.get('chat.claudeSessionIdleTimeoutMinutes')
    const timeoutMs = timeoutMinutes * 60 * 1000

    entry.idleTimer = setTimeout(() => {
      // Don't kill the session while a blocking MCP interaction (a question /
      // approval card on one of Kleron's own tools) is awaiting the user —
      // Cascade is legitimately quiet then. Re-arm and wait for the answer.
      if (kleronMcpInteractionBroker.hasPendingFor(conversationId)) {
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
