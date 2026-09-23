// HttpAgenticSession — the in-process agentic runtime for HTTP chat providers
// (Ollama, OpenRouter, Kimi). Unlike Claude/Codex/Cursor, these providers have
// no CLI process to inject Kleron's MCP server into, so the loop lives HERE in
// main: we own request shaping, streaming, the (future) tool loop, abort, and
// StreamEvent emission. See [[kra-runtime-design]] Q1/Q4/Q6.
//
// The session is a sibling of CodexExecSession: it presents the SAME
// AgentSessionImpl surface so AgentSessionService routes to it transparently.
// Multi-turn is `prompt-replay` — the full message history is replayed on each
// turn (these endpoints are stateless), so there is no server-side resume id.
//
// KEY CALL — no text parser. We synthesize StreamEvents directly at the source
// (exactly like KleronMcpService.emit), broadcasting `parser:event` with
// `agentId = stream:<convId>`, so every existing rich-UI card lights up
// unchanged and StreamParserService.attach()'s parser dispatch is bypassed.

import { settingsService } from '../../services/SettingsService'
import { resolveAgentCwd } from '../../util/resolveCwd'
import { broadcast } from '../../services/windowBroadcast'
import { kleronMcpInteractionBroker } from '../../services/KleronMcpInteractionBroker'
import type { StreamSessionStartOpts } from '../../services/ClaudeStreamSession'
import type { StreamEvent } from '../../../shared/streamEvents'
import type {
  AdapterCapabilities,
  AgentBrand,
  PermissionMode
} from '../../../shared/adapters/types'
import { buildEmulatedPlanPrompt } from '../../../shared/adapters/planPrompt'
import { resolveCapabilities, toolLessCapabilities } from './capabilities'
import { isToolRejection } from './providerErrors'
import { resolveProvider } from './providers/resolve'
import { buildToolCatalog } from './tools/catalog'
import { runLoop, type TurnEmitter } from './loop'
import { dispatchToolCall, getTool } from './tools/dispatcher'
import { MARKER_VERB_TO_TOOL } from './tools/markerVerbTools'
import { attachWriteFileBeforeSnapshot } from './tools/coreTools'
import {
  clearKleronToolConversation,
  dispatchKleronTool,
  isKleronTool,
  kleronToolGateInput,
  type KleronToolContext,
  type KleronToolGateInput
} from './tools/kleronTools'
import type { HttpProvider } from './providers/types'
import { flattenToolHistory, type ChatMessage, type ToolCall } from './request'
import type { PermissionDecision } from '../../services/ClaudeStreamSession'
import type { MarkerDirective } from '../../../shared/adapters/markerGrammar'

interface HttpSessionEntry {
  conversationId: string
  terminalId: string
  cwd: string
  brand: AgentBrand
  model: string
  agentLabel: string
  provider: HttpProvider
  capabilities: AdapterCapabilities
  /** Gate for the shared Kleron MCP tools, or null when `agents.mcp.enabled` is off. */
  kleronGate: KleronToolGateInput | null
  /** Replayed in full on each turn (prompt-replay multi-turn strategy). */
  history: ChatMessage[]
  /** The in-flight turn's controller, or null between turns. */
  abort: AbortController | null
  dead: boolean
  idleTimer: ReturnType<typeof setTimeout> | null
  startedAt: number
  /** Running token totals across the session's turns. */
  totalInputTokens: number
  totalOutputTokens: number
  /** Monotonic counter for synthesizing marker-directive callIds. */
  markerCallSeq: number
  /** Active permission mode — 'plan' injects read-only discipline into the system prompt. */
  permissionMode: PermissionMode
}

function slog(event: string, conversationId: string, meta?: Record<string, unknown>): void {
  console.log(
    `[HttpAgenticSession] ${JSON.stringify({ event, conversationId, ts: Date.now(), ...meta })}`
  )
}

function makeTerminalId(conversationId: string): string {
  return `stream:${conversationId}`
}

/** Short one-line summary for a tool-use / permission card (e.g. "Edit: src/x.ts"). */
function describeToolUse(toolName: string, input: Record<string, unknown>): string {
  // Delegator tools read best with bespoke labels (they don't share
  // formatKleronTool, which is the CLI/parser path only).
  if (toolName === 'kleron_delegate') {
    const prompt = typeof input.prompt === 'string' ? input.prompt : ''
    const head = prompt.slice(0, 60)
    return `Delegate: ${head || 'subtask'}${prompt.length > 60 ? '…' : ''}`
  }
  if (toolName === 'kleron_delegate_await') return 'Delegate await'
  if (toolName === 'kleron_delegate_status') return 'Delegate status'
  const path = input.path ?? input.file_path
  if (typeof path === 'string') return `${toolName}: ${path}`
  if (typeof input.command === 'string') {
    const cmd = input.command
    return `${toolName}: ${cmd.length > 80 ? cmd.slice(0, 80) + '…' : cmd}`
  }
  return toolName
}

export class HttpAgenticSession {
  private sessions = new Map<string, HttpSessionEntry>()

  /**
   * Register a session and resolve its provider. No request is made — the first
   * turn runs on sendUser. Returns the stable `stream:<convId>` terminal id.
   */
  async start(
    opts: StreamSessionStartOpts & { agentLabel?: string; brand?: AgentBrand }
  ): Promise<string> {
    const { conversationId } = opts
    const brand = opts.brand ?? 'ollama'
    const cwd = resolveAgentCwd(opts.cwd)
    const terminalId = makeTerminalId(conversationId)

    if (this.sessions.has(conversationId)) this.stop(conversationId)

    // Ollama has a settings default; remote HTTP brands require an explicit
    // model from the picker (their catalogs are large and key-gated).
    const model = opts.model || (brand === 'ollama' ? settingsService.get('ollama.model') : '')
    if (!model) {
      throw new Error(`[http-agentic] no model specified for brand '${brand}'`)
    }
    const provider = resolveProvider(brand) // throws for unconfigured brands
    // Probe the selected model so a tool-capable one flips planFlow → 'emulated'
    // (exposing kleron_propose_plan + Plan mode). Falls back to the static floor.
    const capabilities = await resolveCapabilities(provider, brand, model)
    // Expose the shared Kleron MCP tools only when MCP is enabled. The http loop
    // is a persistent stream session, so it gates as 'stream-session'.
    const kleronGate = this.kleronGateFor(capabilities)

    const entry: HttpSessionEntry = {
      conversationId,
      terminalId,
      cwd,
      brand,
      model,
      agentLabel: opts.agentLabel ?? brand,
      provider,
      capabilities,
      kleronGate,
      history: [],
      abort: null,
      dead: false,
      idleTimer: null,
      startedAt: Date.now(),
      totalInputTokens: 0,
      totalOutputTokens: 0,
      markerCallSeq: 0,
      permissionMode: 'default'
    }
    const systemPrompt = this.buildSystemPrompt(kleronGate, capabilities)
    if (systemPrompt) entry.history.push({ role: 'system', content: systemPrompt })
    this.sessions.set(conversationId, entry)
    this.resetIdleTimer(conversationId)
    slog('start', conversationId, { terminalId, brand, model })
    return terminalId
  }

  private kleronGateFor(capabilities: AdapterCapabilities): KleronToolGateInput | null {
    return this.mcpEnabled()
      ? kleronToolGateInput({
          nativeInteractionTools: capabilities.nativeInteractionTools,
          transport: 'stream-session',
          planFlow: capabilities.planFlow
        })
      : null
  }

  private mcpEnabled(): boolean {
    try {
      return settingsService.get('agents.mcp.enabled')
    } catch {
      return true
    }
  }

  private interactionTimeoutMinutes(): number {
    try {
      return settingsService.get('agents.mcp.interactionTimeoutMinutes')
    } catch {
      return 30
    }
  }

  /** User-tunable sampling temperature for the loop (undefined → provider default). */
  private samplingTemperature(): number | undefined {
    try {
      return settingsService.get('agents.httpAgentic.temperature')
    } catch {
      return undefined
    }
  }

  /**
   * Context window (Ollama `num_ctx`). The default model window is small enough
   * that the tool catalog + system prompt + a few turns overflow it, so we set a
   * roomier one here; the native Ollama provider applies it (the `/v1` shim could
   * not). Undefined falls back to the model default.
   */
  private contextWindow(): number | undefined {
    try {
      const n = settingsService.get('ollama.numCtx')
      return typeof n === 'number' && n > 0 ? n : undefined
    } catch {
      return undefined
    }
  }

  /**
   * The session's system prompt. Unlike the CLI brands (whose harness owns this),
   * the http loop sends none by default. The guardrails here matter most for the
   * smaller local models this loop targets: handed a large tool menu, they tend to
   * confabulate multi-step workflows (e.g. "make a card" → inventing a wiki
   * dashboard). So we steer them to do exactly what's asked with the single most
   * direct tool, and to route genuine ambiguity through the structured
   * `kleron_ask_user` card (when exposed) rather than free-text prose, which the
   * renderer no longer scrapes for HTTP-agentic brands.
   */
  private buildSystemPrompt(
    kleronGate: KleronToolGateInput | null,
    capabilities: AdapterCapabilities
  ): string | null {
    const lines = [
      'You are an agent inside Kleron, a desktop development workspace. You have tools to read and' +
        ' modify files, run shell commands' +
        (kleronGate ? ', and manage the kanban board and wiki.' : '.'),
      'Do exactly what the user asks: pick the single most direct tool, call it once, then briefly' +
        ' confirm what you did. Never invent extra work, files, or multi-step plans they did not' +
        ' request.'
    ]
    // Small models routinely create a task then declare it done in prose without
    // ever updating its status — leaving a stuck checklist. Make the lifecycle
    // explicit whenever the task tools are exposed.
    if (kleronGate) {
      lines.push(
        'If you track work with tasks, set a task to in_progress when you start it and to completed' +
          ' only after you have actually finished it — never say a task is done without updating its status.'
      )
    }
    if (capabilities.usesMarkerFallback) {
      // Tool-less model: teach the marker grammar (the only way it can act).
      lines.push(this.buildMarkerGrammarPrompt(kleronGate))
    } else if (kleronGate && !kleronGate.nativeInteractionTools) {
      // ask_user is exposed whenever Kleron MCP tools are on for a non-native brand.
      lines.push(
        'For any decision or clarification you need, call kleron_ask_user instead of asking in prose. ' +
          'Issue only one outstanding question at a time — wait for the answer before asking another.'
      )
    }
    return lines.join('\n')
  }

  /**
   * Instructions for tool-less models, which cannot emit native tool calls: they
   * act by writing marker directives inline. Mirrors `KLERON_MARKER_GRAMMAR` —
   * keep the verb/payload examples in sync with `markerGrammar.ts`.
   */
  private buildMarkerGrammarPrompt(kleronGate: KleronToolGateInput | null): string {
    const lines = [
      '',
      'You cannot call tools directly. To take an action, write a directive on its own line:',
      '⟦KLERON:<verb> <one-line JSON>⟧',
      'After writing your directive(s), STOP and wait. Each result comes back in the next message as',
      '⟦KLERON:result {"verb":"<verb>","payload":{…}}⟧ — read it, then continue or finish.',
      'Rules: one directive per line; the JSON must be valid and on a single line; never put a',
      'directive inside a code fence (it will be ignored there).',
      'File & shell verbs:',
      '- read_file {"path":"src/x.ts"}',
      '- write_file {"path":"notes.txt","content":"…"}',
      '- edit_file {"path":"src/x.ts","old_string":"…","new_string":"…","replace_all":false}',
      '- list_dir {"path":"src"}',
      '- bash {"command":"git status --short"}'
    ]
    if (kleronGate) {
      lines.push(
        'Interaction & task verbs:',
        '- ask_user {"questions":[{"question":"…","options":[{"label":"…"},{"label":"…"}]}]}',
        '- propose_plan {"plan":"…markdown plan…"}',
        '- task_create {"subject":"…","activeForm":"…"}',
        '- task_update {"taskId":"…","status":"in_progress"}',
        '- progress {"message":"…"}'
      )
      // The verbs route to kleron_create_artifact / kleron_screenshot_artifact,
      // so don't teach them when those tools are gated off — the directive would
      // only ever come back refused.
      if (kleronGate.artifactsEnabled) {
        lines.push(
          'To show the user a document you built, write_file it first, then publish the path:',
          '- create_artifact {"type":"html","title":"…","path":"artifact.html"}',
          '  (type: html | svg | markdown | mermaid; add "id" to publish a new version of one)',
          'To check your own work on an html artifact — its console output and page size:',
          '- screenshot_artifact {"id":"…"}',
          '  (if it reports errors, fix the file and create_artifact again with the same "id")'
        )
      }
    }
    return lines.join('\n')
  }

  /**
   * Sentinel at the start of the injected plan-mode system message so we can
   * find and replace it in the history without false-matching the base prompt.
   */
  private static readonly PLAN_SENTINEL = '<kleron_plan_mode>'

  /**
   * Ensure the plan-discipline system message is present in the history when in
   * Plan mode and absent otherwise. Appended as a trailing system message so it
   * overrides the base system prompt without mutating it.
   */
  private syncPlanInstruction(entry: HttpSessionEntry): void {
    const planIdx = entry.history.findIndex(
      (m) => m.role === 'system' && m.content.startsWith(HttpAgenticSession.PLAN_SENTINEL)
    )
    if (entry.permissionMode === 'plan' && entry.capabilities.planFlow === 'emulated') {
      const block = buildEmulatedPlanPrompt()
      if (planIdx >= 0) {
        entry.history[planIdx].content = block
      } else {
        entry.history.push({ role: 'system', content: block })
      }
    } else if (planIdx >= 0) {
      entry.history.splice(planIdx, 1)
    }
  }

  /** Append the user message to history and run one turn. */
  sendUser(conversationId: string, text: string): boolean {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) {
      slog('sendUser', conversationId, { status: 'rejected', reason: 'dead-or-missing' })
      return false
    }
    if (entry.abort) {
      // A turn is already streaming — reject rather than race a second request
      // onto the same history.
      slog('sendUser', conversationId, { status: 'rejected', reason: 'turn-in-flight' })
      return false
    }

    entry.history.push({ role: 'user', content: text })

    const controller = new AbortController()
    entry.abort = controller
    this.emit(entry, { type: 'turn:start', message: '', model: entry.model })

    const emitter: TurnEmitter = {
      text: (delta) => {
        this.emit(entry, { type: 'agent:reasoning', message: '', content: delta })
      },
      usage: (u) => {
        entry.totalInputTokens += u.inputTokens ?? 0
        entry.totalOutputTokens += u.outputTokens ?? 0
        // The chat HUD's context-window bar is driven by contextUsedTokens /
        // contextLimit. History is replayed each turn, so this turn's prompt
        // (inputTokens) already reflects the whole conversation; + the response
        // ≈ how full the window is now. The limit is the Ollama num_ctx.
        const contextUsedTokens = (u.inputTokens ?? 0) + (u.outputTokens ?? 0)
        const contextLimit = this.contextWindow()
        this.emit(entry, {
          type: 'agent:usage',
          message: '',
          usageSource: entry.brand,
          model: entry.model,
          turnInputTokens: u.inputTokens,
          turnOutputTokens: u.outputTokens,
          inputTokens: entry.totalInputTokens,
          outputTokens: entry.totalOutputTokens,
          ...(contextUsedTokens > 0 && { contextUsedTokens }),
          ...(contextLimit && { contextLimit })
        })
      }
    }

    slog('turn-start', conversationId, { historyLength: entry.history.length, model: entry.model })
    this.runTurn(entry, controller, emitter)

    this.resetIdleTimer(conversationId)
    return true
  }

  /**
   * Run the loop for the current turn. If an upstream rejects native tool calling
   * that the catalog advertised (and the provider couldn't reroute around it),
   * drop the session to the marker grammar and continue the SAME turn: the user
   * message is already in history and finished tool exchanges are flattened, so
   * nothing is re-sent or re-run.
   */
  private runTurn(
    entry: HttpSessionEntry,
    controller: AbortController,
    emitter: TurnEmitter
  ): void {
    const { conversationId } = entry
    // Tool-less models drive the loop through marker directives (taught in the
    // system prompt), so the native tool catalog is omitted to save context.
    const useMarkers = entry.capabilities.usesMarkerFallback
    let continued = false

    runLoop({
      provider: entry.provider,
      model: entry.model,
      messages: entry.history, // mutated in place across iterations (prompt-replay)
      tools: useMarkers ? [] : buildToolCatalog(entry.kleronGate),
      temperature: this.samplingTemperature(),
      numCtx: this.contextWindow(),
      signal: controller.signal,
      emit: emitter,
      runTool: (call) => this.runTool(entry, call, controller.signal),
      ...(useMarkers
        ? {
            runMarkerDirective: (directive) =>
              this.runMarkerDirective(entry, directive, controller.signal)
          }
        : {})
    })
      .then(() => {
        this.emit(entry, { type: 'turn:end', message: '' })
        slog('turn-end', conversationId, { historyLength: entry.history.length })
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) {
          // Clean interrupt — close the turn bubble without an error card.
          this.emit(entry, { type: 'turn:end', message: 'interrupted' })
          slog('turn-aborted', conversationId)
        } else if (!useMarkers && isToolRejection(err)) {
          slog('turn-tool-fallback', conversationId, { error: err.message })
          this.fallBackToMarkers(entry)
          emitter.text(
            `_(The provider rejected tool calling for ${entry.model}; continuing this chat with text-marker commands.)_\n\n`
          )
          continued = true
          this.runTurn(entry, controller, emitter)
        } else {
          const message = err instanceof Error ? err.message : String(err)
          this.emit(entry, { type: 'agent:error', message })
          slog('turn-error', conversationId, { error: message })
        }
      })
      .finally(() => {
        if (continued) return
        if (entry.abort === controller) entry.abort = null
        this.resetIdleTimer(conversationId)
      })
  }

  /** Switch a live session to the marker grammar (tools, prompt, and history). */
  private fallBackToMarkers(entry: HttpSessionEntry): void {
    entry.capabilities = toolLessCapabilities(entry.brand)
    entry.kleronGate = this.kleronGateFor(entry.capabilities)
    flattenToolHistory(entry.history)
    const prompt = this.buildSystemPrompt(entry.kleronGate, entry.capabilities)
    if (entry.history[0]?.role === 'system') {
      if (prompt) entry.history[0] = { role: 'system', content: prompt }
      else entry.history.shift()
    } else if (prompt) {
      entry.history.unshift({ role: 'system', content: prompt })
    }
  }

  /** Abort the in-flight turn; the run's catch emits a clean turn:end. */
  interrupt(conversationId: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) return
    slog('interrupt', conversationId)
    // Cancel any tool-permission card awaiting the user, then abort the fetch.
    kleronMcpInteractionBroker.cancelByConversation(conversationId, 'Interrupted')
    entry.abort?.abort()
  }

  // ── Tool execution: events + permission gating + dispatch ───────────────────

  /**
   * Run one model-requested tool call. Surfaces the invocation as the right
   * rich-UI event (diff card / shell card / tool chip), gates mutating tools
   * through the permission broker, dispatches, and surfaces the result. Never
   * throws — a failure becomes an error tool-result the model sees.
   *
   * Kleron MCP tools are handled separately: they self-gate and emit their own
   * semantic StreamEvents (plan/question/task cards), so we run them via the
   * shared registry without a generic tool-use chip or a consumer-side gate.
   */
  private async runTool(
    entry: HttpSessionEntry,
    call: ToolCall,
    signal: AbortSignal
  ): Promise<{ content: string; isError: boolean }> {
    const toolName = call.function.name
    const tool = getTool(toolName)

    let input: Record<string, unknown>
    try {
      input = call.function.arguments ? JSON.parse(call.function.arguments) : {}
    } catch {
      const content = `Invalid JSON arguments for '${toolName}': ${call.function.arguments}`
      this.emitToolResult(entry, call.id, content, true)
      return { content, isError: true }
    }

    if (isKleronTool(toolName)) {
      // Self-gating, self-emitting — the handler owns its rich-UI events; we just
      // thread the context and return the result text for the model's history.
      return dispatchKleronTool(toolName, input, this.kleronCtx(entry))
    }

    // Mutating tools gate FIRST so a denied tool never shows a misleading
    // edited/ran chip. The renderer auto-allows per Auto mode / always-allow.
    if (tool?.mutating) {
      const decision = await this.requestPermission(entry, toolName, input)
      if (!decision.allowed) {
        const content = decision.message || 'Denied by user'
        this.emitToolResult(entry, call.id, content, true)
        return { content, isError: true }
      }
      if (decision.updatedInput) input = decision.updatedInput
    }

    // Snapshot the prior body for write_file BEFORE emit + execute so the
    // renderer can show a true before/after slice mid-stream (WS10-7).
    if (toolName === 'write_file') {
      input = await attachWriteFileBeforeSnapshot(input, entry.cwd)
    }

    const eventType =
      tool?.surface === 'file-edit'
        ? 'agent:file-edit'
        : tool?.surface === 'shell-cmd'
          ? 'agent:shell-cmd'
          : 'agent:tool-use'
    this.emit(entry, {
      type: eventType,
      toolName,
      toolInput: input,
      callId: call.id,
      message: describeToolUse(toolName, input)
    })

    const result = await dispatchToolCall(toolName, input, { cwd: entry.cwd, signal })
    this.emitToolResult(entry, call.id, result.content, result.isError)
    return result
  }

  /**
   * Execute one marker-fallback directive (tool-less models). Maps the verb to
   * its backing tool, synthesizes a ToolCall, and runs it through `runTool` so
   * the rich-UI events, permission gating, and dispatch are identical to the
   * native path. Returns the tool result for the loop to inject as a marker
   * result envelope.
   */
  private async runMarkerDirective(
    entry: HttpSessionEntry,
    directive: MarkerDirective,
    signal: AbortSignal
  ): Promise<{ content: string; isError: boolean }> {
    const toolName = MARKER_VERB_TO_TOOL[directive.verb]
    if (!toolName) {
      return { content: `Unknown directive verb: ${directive.verb}`, isError: true }
    }
    // The PM verbs are backed by Kleron MCP tools — unavailable when MCP is off.
    if (isKleronTool(toolName) && !entry.kleronGate) {
      return {
        content: `The ${directive.verb} directive is unavailable (Kleron tools are disabled).`,
        isError: true
      }
    }
    const call: ToolCall = {
      id: `marker-${entry.conversationId}-${++entry.markerCallSeq}`,
      type: 'function',
      function: { name: toolName, arguments: JSON.stringify(directive.payload ?? {}) }
    }
    return this.runTool(entry, call, signal)
  }

  /** The per-session context the shared Kleron tool handlers run against. */
  private kleronCtx(entry: HttpSessionEntry): KleronToolContext {
    return {
      conversationId: entry.conversationId,
      brand: entry.brand,
      emit: (partial) => this.emit(entry, partial),
      requestDecision: (req) => this.requestDecision(entry, req)
    }
  }

  /**
   * Emit a synthetic `agent:permission-request` and block on the broker's
   * decision. Throws InteractionBusyError (no card) when the conversation
   * already has a live interaction. Throws on timeout/cancellation after
   * broadcasting the cancel so the renderer drops the dead card. Backs both
   * the core-tool consumer gate (`requestPermission`) and the self-gating
   * Kleron tool handlers (via `kleronCtx`).
   */
  private async requestDecision(
    entry: HttpSessionEntry,
    req: { toolName: string; toolInput: Record<string, unknown>; message: string }
  ): Promise<PermissionDecision> {
    const requestId = kleronMcpInteractionBroker.nextRequestId()
    // Claim the conversation slot BEFORE emitting the card. wait() throws
    // InteractionBusyError synchronously on conflict — no UI, no cancel broadcast.
    const pending = kleronMcpInteractionBroker.wait({
      requestId,
      conversationId: entry.conversationId,
      sessionToken: entry.conversationId, // no MCP session token here; convId scopes cancellation
      toolName: req.toolName,
      timeoutMinutes: this.interactionTimeoutMinutes()
      // No `ackSeconds`: this loop calls tool handlers in-process, so there is
      // no MCP client request timeout to duck under. Blocking for the full
      // interaction timeout is both safe and the better UX — the tool result
      // carries the answer directly instead of a replayed user turn.
    })
    this.emit(entry, {
      type: 'agent:permission-request',
      message: req.message,
      permission: { requestId, toolName: req.toolName, toolInput: req.toolInput }
    })
    try {
      return await pending
    } catch (err) {
      broadcast('kleronMcp:interaction-cancelled', {
        conversationId: entry.conversationId,
        requestId
      })
      throw err
    }
  }

  /** Consumer-side allow/deny gate for mutating CORE tools (never throws). */
  private async requestPermission(
    entry: HttpSessionEntry,
    toolName: string,
    toolInput: Record<string, unknown>
  ): Promise<{ allowed: boolean; updatedInput?: Record<string, unknown>; message?: string }> {
    try {
      const decision = await this.requestDecision(entry, {
        toolName,
        toolInput,
        message: describeToolUse(toolName, toolInput)
      })
      return {
        allowed: decision.behavior === 'allow',
        updatedInput: decision.updatedInput,
        message: decision.message
      }
    } catch (err) {
      return { allowed: false, message: err instanceof Error ? err.message : 'Cancelled' }
    }
  }

  private emitToolResult(
    entry: HttpSessionEntry,
    callId: string,
    content: string,
    isError: boolean
  ): void {
    this.emit(entry, {
      type: 'agent:tool-result',
      callId,
      content: content.slice(0, 2000),
      isError,
      message: isError ? 'Tool error' : 'Tool result'
    })
  }

  /**
   * Store the permission mode on the session and sync the system prompt. In Plan
   * mode the plan-discipline block is appended so the model calls
   * `kleron_propose_plan` instead of implementing; switching away removes it.
   *
   * The facade passes `ClaudePermissionMode` (CLI-centric); we map to the
   * adapter-level `PermissionMode` used internally.
   */
  setPermissionMode(conversationId: string, mode: string): boolean {
    const entry = this.sessions.get(conversationId)
    if (!entry) return false
    const mapped: PermissionMode =
      mode === 'plan'
        ? 'plan'
        : mode === 'acceptEdits' || mode === 'bypassPermissions'
          ? 'auto'
          : 'default'
    entry.permissionMode = mapped
    this.syncPlanInstruction(entry)
    slog('setPermissionMode', conversationId, { mode: mapped })
    return true
  }

  /**
   * Core-tool permission prompts route through the Kleron MCP broker — their
   * `kleron-mcp:`-prefixed requestIds are resolved directly by `claudeStreamIpc`
   * (→ `kleronMcpInteractionBroker.resolve`), never reaching this facade method.
   * Returning false flags an unexpected direct call.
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
    clearKleronToolConversation(conversationId)
    entry.abort?.abort()
    this.sessions.delete(conversationId)

    // Mirror the stream-session finalize: a session-end agent:complete closes
    // the chat message, plus a terminal:exit for any terminal-view listeners.
    this.emit(entry, { type: 'agent:complete', message: 'Session ended' })
    broadcast('terminal:exit', { id: entry.terminalId, exitCode: 0 })
  }

  isAlive(conversationId: string): boolean {
    const entry = this.sessions.get(conversationId)
    return !!entry && !entry.dead
  }

  /** Stateless endpoints — no server-side resume id (multi-turn is replay). */
  getSessionId(): string | undefined {
    return undefined
  }

  stopAll(): void {
    for (const conversationId of Array.from(this.sessions.keys())) {
      this.stop(conversationId)
    }
  }

  // ── Synthetic StreamEvent emission (mirrors KleronMcpService.emit) ──────────

  private emit(entry: HttpSessionEntry, partial: Omit<StreamEvent, 'agentId' | 'timestamp'>): void {
    const event: StreamEvent = {
      ...partial,
      agentId: entry.terminalId,
      agentLabel: partial.agentLabel ?? entry.agentLabel,
      timestamp: Date.now()
    }
    broadcast('parser:event', [event])
  }

  // ── Idle timer — sole expiry mechanism; mirrors Codex (same setting) ────────

  private resetIdleTimer(conversationId: string): void {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead) return
    this.clearIdleTimer(entry)

    const timeoutMinutes = settingsService.get('chat.claudeSessionIdleTimeoutMinutes')
    const timeoutMs = timeoutMinutes * 60 * 1000

    entry.idleTimer = setTimeout(() => {
      // Don't expire while a blocking MCP interaction awaits the user (the loop
      // is legitimately idle then) — re-arm and wait for the answer instead.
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

  private clearIdleTimer(entry: HttpSessionEntry): void {
    if (entry.idleTimer) {
      clearTimeout(entry.idleTimer)
      entry.idleTimer = null
    }
  }
}

export const httpAgenticSession = new HttpAgenticSession()
