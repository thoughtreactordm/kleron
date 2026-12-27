// HttpAgenticSession — the in-process agentic runtime for HTTP chat providers
// (Ollama, OpenRouter, Kimi). Unlike Claude/Codex/Cursor, these providers have
// no CLI process to inject Kleron's MCP server into, so the loop lives HERE in
// main: we own request shaping, streaming, the (future) tool loop, abort, and
// StreamEvent emission. See [[kra-runtime-design]] Q1/Q4/Q6.
//
// The session is a sibling of CodexExecSession: it presents the SAME
// AgentSessionImpl surface so AgentSessionService routes to it transparently.
// Multi-turn is `prompt-replay` — the message history is replayed on each turn
// (these endpoints are stateless), so there is no server-side resume id. A
// chat's history is rebuilt from the stored chat on start, and compaction.ts
// keeps it inside the context window (spec-chat-compaction CC5, CC6).
//
// KEY CALL — no text parser. We synthesize StreamEvents directly at the source
// (exactly like KleronMcpService.emit), broadcasting `parser:event` with
// `agentId = stream:<convId>`, so every existing rich-UI card lights up
// unchanged and StreamParserService.attach()'s parser dispatch is bypassed.

import { randomUUID } from 'node:crypto'
import { settingsService } from '../../services/SettingsService'
import { recordSessionStop } from '../../services/sessionStop'
import type { SessionStopReason } from '@shared/sessionStop'
import { secretsReady } from '../../services/secretsHost'
import { resolveAgentCwd } from '../../util/resolveCwd'
import { SessionRegistry, type IdleTimer, type SessionEntryBase } from '../sessionLifecycle'
import { broadcast, queueBroadcast } from '../../services/windowBroadcast'
import { kleronMcpInteractionBroker } from '../../services/KleronMcpInteractionBroker'
import { checkBlockedShellCommand } from '../../services/checks/shellCheckGuard'
import {
  gatedRunDecision,
  requestKleronDecision,
  type KleronDecisionRequest
} from '../../services/requestKleronDecision'
import type { StreamSessionStartOpts } from '../../services/ClaudeStreamSession'
import type { AgentImageBlock } from '../../../shared/agentImages'
import { FAMILIAR_MIN_CONTEXT_TOKENS } from '../../../shared/familiar/helpers'
import { clipToolResult, type StreamEvent } from '../../../shared/streamEvents'
import type {
  AdapterCapabilities,
  AgentBrand,
  PermissionMode
} from '../../../shared/adapters/types'
import { buildEmulatedPlanPrompt } from '../../../shared/adapters/planPrompt'
import { resolveModelCapabilities, toolLessCapabilities } from './capabilities'
import { isToolRejection } from './providerErrors'
import { resolveProvider } from './providers/resolve'
import { buildToolCatalog } from './tools/catalog'
import { sessionSteer } from '../../kleron-tools/modeSteer'
import { getAdditionalWorkspaceDirs } from '../../services/projectState'
import { ollamaKeepAliveValue } from '../../../shared/ollama'
import type { ResolvedOllamaRuntime } from '../../../shared/ollamaRuntime'
import { ollamaRuntimeFor } from '../../services/ollamaRuntime'
import { runLoop, type TurnEmitter } from './loop'
import { accumulateUsage, type UsageTotals } from './usage'
import { dispatchToolCall, getTool } from './tools/dispatcher'
import { coreMarkerGrammarLines, MARKER_VERB_TO_TOOL } from './tools/markerVerbTools'
import { attachWriteFileBeforeSnapshot, type ToolResult } from './tools/coreTools'
import {
  chatToolScope,
  clearKleronToolConversation,
  dispatchKleronTool,
  exposesKleronTool,
  getKleronTool,
  isConversationPeekable,
  isKleronTool,
  kleronToolGateInput,
  toolRoot,
  type KleronToolContext,
  type KleronToolGateInput
} from '../../kleron-tools'
import type { HttpProvider } from './providers/types'
import { closeOpenToolCalls, flattenToolHistory, type ChatMessage, type ToolCall } from './request'
import {
  calibrateCharsPerToken,
  estimateHistoryTokens,
  hydrateHistory,
  isCheckpointMessage,
  planCheckpoint,
  replaceCheckpointSummary,
  replayView,
  requestChars,
  runCheckpoint,
  type TokenBudget
} from './compaction'
import {
  editCheckpoint,
  latestCheckpointId,
  loadForResume,
  recordCheckpoint,
  saveCheckpoint,
  summarizeCheckpoint,
  type UserTurnRef
} from './checkpointStore'
import { CHARS_PER_TOKEN } from '../../../shared/chatTranscript'
import { formatHandoffMessage } from '../../services/chatHandoffFormat'
import type { CompactionTrigger } from '../../../shared/streamEvents'
import type { PermissionDecision } from '../../services/ClaudeStreamSession'
import type { ToolGate } from '../../../shared/permissions'
import type { MarkerDirective } from '../../../shared/adapters/markerGrammar'
import type { ReasoningEffort } from '../../../shared/modelCapabilities'

interface HttpSessionEntry extends SessionEntryBase {
  conversationId: string
  terminalId: string
  cwd: string
  /** The PM root the session's Kleron tools are bound to; unset → the open project. */
  projectRoot: string | undefined
  /** The chat's own space, pinned at start (WS35-9; see `KleronToolContext.spaceRoot`). */
  spaceRoot: string | undefined
  /** A Hub-scope chat (spec-hub H30; see `KleronToolContext.hub`). */
  hub: boolean
  brand: AgentBrand
  model: string
  agentLabel: string
  provider: HttpProvider
  capabilities: AdapterCapabilities
  /** Gate for the shared Kleron MCP tools, or null when `agents.mcp.enabled` is off. */
  kleronGate: KleronToolGateInput | null
  /** Decides every tool call before it runs (a Familiar run, WS31-9). Replaces the permission card. */
  toolGate: ToolGate | undefined
  /** Replayed on each turn (prompt-replay), pruned and checkpointed by compaction.ts. */
  history: ChatMessage[]
  /** The in-flight turn's controller, or null between turns. */
  abort: AbortController | null
  startedAt: number
  /** Running token and cost totals across the session's turns. */
  usageTotals: UsageTotals
  /** The same totals for the user turn in flight, across its tool rounds. */
  turnTotals: UsageTotals
  /** Owner instructions for the turn in flight, taken between tool calls (`steer`). */
  steers: string[]
  /**
   * A gated run's session id. Its history is kept under it when the session
   * stops, so a reply to the run's request resumes it (`sessionResume`).
   */
  sessionId?: string
  /** Asked to resume a history this process no longer has (an app restart). */
  lostResume: boolean
  /** Ollama `num_ctx` for this session; unset → the `ollama.numCtx` setting. */
  numCtx?: number
  /** The runtime the current turn's requests go out with (Ollama); the HUD reads its window. */
  ollamaRuntime?: ResolvedOllamaRuntime
  /** Monotonic counter for synthesizing marker-directive callIds. */
  markerCallSeq: number
  /** Active permission mode — 'plan' injects read-only discipline into the system prompt. */
  permissionMode: PermissionMode
  /** Probed context window from the provider catalog, when known. */
  contextLength?: number
  /** The chat's effort, kept only when the model's catalog lists it (gateways only). */
  reasoningEffort?: ReasoningEffort
  /**
   * The history's genuine user turns (not tool images, marker results or
   * steers) and where each is stored: checkpoints fold whole turns and point
   * at stored message ids (spec-chat-compaction CC6).
   */
  userTurns: WeakMap<ChatMessage, UserTurnRef>
  /** Characters per token, calibrated from the last prompt size the provider reported. */
  charsPerToken: number
  /** Characters the last request carried, for that calibration. */
  lastSentChars: number
  /** Characters of the tool catalog every request carries. */
  overheadChars: number
}

/** The compaction settings, read fresh per turn (spec-chat-compaction §6.4). */
interface CompactionSettings {
  enabled: boolean
  triggerRatio: number
  keepToolTurns: number
}

function slog(event: string, conversationId: string, meta?: Record<string, unknown>): void {
  console.log(
    `[HttpAgenticSession] ${JSON.stringify({ event, conversationId, ts: Date.now(), ...meta })}`
  )
}

/** Histories kept for replies to gated runs; the oldest goes first past this. */
const KEPT_HISTORIES = 20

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
  if (toolName === 'kleron_delegate_cancel') return 'Delegate cancel'
  if (toolName === 'kleron_delegate_route') return 'Delegate route preview'
  const path = input.path ?? input.file_path
  if (typeof path === 'string') return `${toolName}: ${path}`
  if (typeof input.command === 'string') {
    const cmd = input.command
    return `${toolName}: ${cmd.length > 80 ? cmd.slice(0, 80) + '…' : cmd}`
  }
  return toolName
}

export class HttpAgenticSession {
  private sessions = new SessionRegistry<HttpSessionEntry>()
  /**
   * Gated runs' histories by session id, kept in memory only: a reply after
   * an app restart finds nothing, reports `lostResume`, and the executor
   * seeds a new session with the request's thread instead.
   */
  private kept = new Map<string, ChatMessage[]>()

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

    if (this.sessions.has(conversationId)) this.stop(conversationId, 'superseded')

    // Ollama has a settings default; remote HTTP brands require an explicit
    // model from the picker (their catalogs are large and key-gated).
    const model = opts.model || (brand === 'ollama' ? settingsService.get('ollama.model') : '')
    if (!model) {
      throw new Error(`[http-agentic] no model specified for brand '${brand}'`)
    }
    await secretsReady()
    const provider = resolveProvider(brand) // throws for unconfigured brands
    // Probe the selected model so a tool-capable one flips planFlow → 'emulated'
    // (exposing kleron_propose_plan + Plan mode). Falls back to the static floor.
    const { capabilities, contextLength, efforts } = await resolveModelCapabilities(
      provider,
      brand,
      model
    )
    // A level the catalog doesn't list for this model (a sticky pick from
    // another agent) is dropped, so the model runs at its own default.
    const reasoningEffort = efforts?.find((e) => e === opts.effort)
    // Expose the shared Kleron MCP tools only when MCP is enabled. The http loop
    // is a persistent stream session, so it gates as 'stream-session'.
    const scope = chatToolScope({ conversationId, projectRoot: opts.projectRoot })
    const kleronGate = this.kleronGateFor(
      capabilities,
      scope.hub,
      cwd,
      conversationId,
      toolRoot({ projectRoot: opts.projectRoot, ...scope })
    )
    const numCtx = opts.toolGate
      ? this.gatedRunContext(brand, model, capabilities, contextLength)
      : undefined
    const resumeId = opts.toolGate ? opts.resumeSessionId : undefined
    const kept = resumeId ? this.kept.get(resumeId) : undefined
    if (resumeId) this.kept.delete(resumeId)
    // A chat replays its stored talk (from the latest checkpoint on), so a
    // restart, idle timeout or model switch picks up where it left off.
    const hydrated = opts.toolGate ? null : this.hydrate(conversationId)
    const userTurns = new WeakMap<ChatMessage, UserTurnRef>()
    for (const [msg, messageId] of hydrated?.userTurnIds ?? []) {
      userTurns.set(msg, { messageId, sentAt: 0 })
    }

    const entry: HttpSessionEntry = {
      conversationId,
      terminalId,
      cwd,
      projectRoot: opts.projectRoot,
      spaceRoot: scope.spaceRoot,
      hub: scope.hub,
      brand,
      model,
      agentLabel: opts.agentLabel ?? brand,
      provider,
      capabilities,
      kleronGate,
      toolGate: opts.toolGate,
      history: kept ?? hydrated?.messages ?? [],
      abort: null,
      dead: false,
      idle: this.idleTimerFor(conversationId, terminalId),
      startedAt: Date.now(),
      usageTotals: { inputTokens: 0, outputTokens: 0 },
      turnTotals: { inputTokens: 0, outputTokens: 0 },
      steers: [],
      ...(opts.toolGate && { sessionId: kept ? resumeId : `http-${randomUUID()}` }),
      lostResume: (!!resumeId && !kept) || hydrated === undefined,
      ...(numCtx && { numCtx }),
      markerCallSeq: 0,
      permissionMode: 'default',
      contextLength,
      ...(reasoningEffort && { reasoningEffort }),
      userTurns,
      charsPerToken: CHARS_PER_TOKEN,
      lastSentChars: 0,
      overheadChars: 0
    }
    // A resumed history already opens with a system prompt; this replaces it.
    this.refreshKleronGate(entry)
    this.sessions.set(conversationId, entry)
    entry.idle.reset()
    slog('start', conversationId, {
      terminalId,
      brand,
      model,
      ...(reasoningEffort && { effort: reasoningEffort }),
      ...(resumeId && { resumed: !!kept }),
      ...(hydrated && { hydratedMessages: hydrated.messages.length })
    })
    return terminalId
  }

  /**
   * The chat's stored talk as a history (CC6), or null when it has none.
   * Undefined when it couldn't be read: the session starts empty and reports
   * `lostResume`, so the renderer replays the thread into the first prompt.
   */
  private hydrate(conversationId: string): ReturnType<typeof hydrateHistory> | null | undefined {
    try {
      const loaded = loadForResume(conversationId)
      if (!loaded || loaded.stored.length === 0) return null
      return hydrateHistory(loaded.stored, loaded.checkpoint, {
        formatAssistantMessage: formatHandoffMessage
      })
    } catch (err) {
      console.warn(
        `[HttpAgenticSession] ${JSON.stringify({ event: 'hydrate-failed', conversationId, error: String(err) })}`
      )
      return undefined
    }
  }

  /**
   * Check a gated (Familiar) run's model, and return its Ollama `num_ctx`.
   * The gate and Familiar's own tools ride native tool calls, so a model on
   * the marker grammar can't run; nor can one whose known window is under
   * FAMILIAR_MIN_CONTEXT_TOKENS. Ollama's window is ours to set: a run gets at
   * least that much, or the setting when it is larger.
   */
  private gatedRunContext(
    brand: AgentBrand,
    model: string,
    capabilities: AdapterCapabilities,
    contextLength: number | undefined
  ): number | undefined {
    if (capabilities.usesMarkerFallback) {
      throw new Error(
        `${brand}:${model} can't call tools (or its provider didn't say it can), so it ` +
          "can't run for Familiar. Pick a tool-calling model."
      )
    }
    if (contextLength !== undefined && contextLength < FAMILIAR_MIN_CONTEXT_TOKENS) {
      throw new Error(
        `${brand}:${model}'s ${contextLength}-token context is too small for a Familiar ` +
          `run, which needs ${FAMILIAR_MIN_CONTEXT_TOKENS}.`
      )
    }
    if (brand !== 'ollama') return undefined
    return Math.max(this.contextWindow() ?? 0, FAMILIAR_MIN_CONTEXT_TOKENS)
  }

  private kleronGateFor(
    capabilities: AdapterCapabilities,
    hub: boolean,
    cwd: string,
    conversationId: string,
    root: string | null
  ): KleronToolGateInput | null {
    return this.mcpEnabled()
      ? kleronToolGateInput({
          nativeInteractionTools: capabilities.nativeInteractionTools,
          transport: 'stream-session',
          planFlow: capabilities.planFlow,
          taskSource: capabilities.taskSource,
          hub,
          cwd,
          conversationId,
          root,
          chatPeekable: isConversationPeekable({ conversationId, hub, root })
        })
      : null
  }

  private mcpEnabled(): boolean {
    try {
      return settingsService.get('agents.mcp.enabled')
    } catch {
      // settings not readable: MCP stays enabled, its default
      return true
    }
  }

  /** User-tunable sampling temperature for the loop (undefined → provider default). */
  private samplingTemperature(): number | undefined {
    try {
      return settingsService.get('agents.httpAgentic.temperature')
    } catch {
      // settings not readable: use the provider's default temperature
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
      // settings not readable: fall back to the model's default context window
      return undefined
    }
  }

  /** Ollama `keep_alive` from the `ollama.keepAlive` setting; undefined leaves it to Ollama. */
  private keepAlive(): string | number | undefined {
    try {
      return ollamaKeepAliveValue(settingsService.get('ollama.keepAlive'))
    } catch {
      // settings not readable: leave keep_alive to Ollama
      return undefined
    }
  }

  /**
   * The model's runtime profile for this turn (Ollama only), over the global settings. Read
   * every turn, so a profile edit applies to the next message without restarting the session.
   */
  private async turnRuntime(entry: HttpSessionEntry): Promise<ResolvedOllamaRuntime | undefined> {
    if (entry.brand !== 'ollama') return undefined
    entry.ollamaRuntime = await ollamaRuntimeFor(entry.model, 'chat', {
      numCtx: this.contextWindow(),
      minNumCtx: entry.numCtx,
      temperature: this.samplingTemperature(),
      keepAlive: this.keepAlive()
    })
    return entry.ollamaRuntime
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
    capabilities: AdapterCapabilities,
    cwd: string,
    conversationId: string,
    extraRoots: readonly string[]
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
    if (kleronGate) {
      const modeSteer = sessionSteer(cwd, conversationId, { workspaceRoots: [cwd, ...extraRoots] })
      if (modeSteer) lines.push(modeSteer)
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
   * act by writing marker directives inline. The core verbs come from
   * `coreMarkerGrammarLines`; the interaction/PM verbs are chat-only.
   */
  private buildMarkerGrammarPrompt(kleronGate: KleronToolGateInput | null): string {
    const lines = ['', ...coreMarkerGrammarLines({ bash: true })]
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
  sendUser(conversationId: string, text: string, imageBlocks?: AgentImageBlock[]): boolean {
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

    // Re-read the gate (and the mode steer riding the system prompt) each turn,
    // so a mode or feature toggle — e.g. the welcome agent applying a mode —
    // widens or narrows the tools from the next message on.
    this.refreshKleronGate(entry)
    // An interrupted turn can leave a tool call unanswered; steers it never
    // reached go ahead of this message.
    closeOpenToolCalls(entry.history)
    const content = [...entry.steers.splice(0), text].join('\n\n')
    const images = imageBlocks
      ?.filter((b) => b.type === 'image' && b.source?.type === 'base64' && Boolean(b.source.data))
      .map((b) => ({ mimeType: b.source.media_type, base64: b.source.data }))
    const userTurn: ChatMessage = { role: 'user', content, ...(images?.length ? { images } : {}) }
    entry.history.push(userTurn)
    entry.userTurns.set(userTurn, { sentAt: Date.now() })
    entry.turnTotals = { inputTokens: 0, outputTokens: 0 }

    const controller = new AbortController()
    entry.abort = controller
    this.emit(entry, {
      type: 'turn:start',
      message: '',
      model: entry.model,
      ...(entry.sessionId && { sessionId: entry.sessionId })
    })

    const emitter: TurnEmitter = {
      text: (delta) => {
        this.emit(entry, { type: 'agent:reasoning', message: '', content: delta })
      },
      thinking: (delta) => {
        this.emit(entry, { type: 'agent:thinking', message: '', content: delta })
      },
      usage: (u) => {
        const usageFields = accumulateUsage(entry.usageTotals, u, entry.turnTotals)
        // Ollama's prompt_eval_count leaves out a reused KV-cache prefix, so
        // only the gateways' full prompt counts calibrate the estimate.
        const calibrated =
          entry.brand !== 'ollama' &&
          calibrateCharsPerToken(entry.lastSentChars, u.inputTokens ?? 0)
        if (calibrated) entry.charsPerToken = calibrated
        // The chat HUD's context-window bar is driven by contextUsedTokens /
        // contextLimit. History is replayed each turn, so this turn's prompt
        // (inputTokens) already reflects the whole conversation; + the response
        // ≈ how full the window is now. Ollama uses num_ctx; catalog brands use
        // their probed context window (Kimi has no catalog list, so undefined).
        const contextUsedTokens = (u.inputTokens ?? 0) + (u.outputTokens ?? 0)
        const contextLimit = this.contextLimit(entry)
        this.emit(entry, {
          type: 'agent:usage',
          message: '',
          usageSource: entry.brand,
          model: entry.model,
          ...usageFields,
          ...(contextUsedTokens > 0 && { contextUsedTokens }),
          ...(contextLimit && { contextLimit })
        })
      }
    }

    slog('turn-start', conversationId, { historyLength: entry.history.length, model: entry.model })
    this.runTurn(entry, controller, emitter, true)

    entry.idle.reset()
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
    emitter: TurnEmitter,
    compactFirst = false
  ): void {
    const { conversationId } = entry
    // Tool-less models drive the loop through marker directives (taught in the
    // system prompt), so the native tool catalog is omitted to save context.
    const useMarkers = entry.capabilities.usesMarkerFallback
    let continued = false
    const tools = useMarkers
      ? []
      : buildToolCatalog(entry.kleronGate, entry.capabilities.visionInput)
    entry.overheadChars = tools.length ? JSON.stringify(tools).length : 0

    this.turnRuntime(entry)
      .then(async (ollamaRuntime) => {
        // A new message may push the window past the checkpoint threshold.
        if (compactFirst) await this.autoCheckpoint(entry)
        return ollamaRuntime
      })
      .then((ollamaRuntime) =>
        runLoop({
          provider: entry.provider,
          model: entry.model,
          messages: entry.history, // mutated in place across iterations (prompt-replay)
          replayView: (messages) => this.replayView(entry, messages),
          tools,
          visionInput: entry.capabilities.visionInput,
          temperature: this.samplingTemperature(),
          numCtx: entry.numCtx ?? this.contextWindow(),
          keepAlive: entry.brand === 'ollama' ? this.keepAlive() : undefined,
          reasoningEffort: entry.reasoningEffort,
          ollamaRuntime,
          signal: controller.signal,
          emit: emitter,
          runTool: (call) => this.runTool(entry, call, controller.signal),
          takeSteer: () => entry.steers.splice(0).join('\n\n') || undefined,
          ...(useMarkers
            ? {
                runMarkerDirective: (directive) =>
                  this.runMarkerDirective(entry, directive, controller.signal)
              }
            : {})
        })
      )
      .then(() => {
        if (entry.steers.length && !entry.dead) {
          // A steer landed after the loop's last look: it is this turn's, not the next.
          continued = true
          this.runTurn(entry, controller, emitter)
          return
        }
        this.endTurn(entry, controller, '')
        slog('turn-end', conversationId, { historyLength: entry.history.length })
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) {
          // Clean interrupt — close the turn bubble without an error card.
          this.endTurn(entry, controller, 'interrupted')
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
        entry.idle.reset()
      })
  }

  /**
   * Close the turn. The session is free before turn:end goes out, because a
   * listener may send the next turn from it (an executor's queued steer).
   */
  private endTurn(entry: HttpSessionEntry, controller: AbortController, message: string): void {
    if (entry.abort === controller) entry.abort = null
    this.emit(entry, { type: 'turn:end', message })
  }

  // ── Context compaction (spec-chat-compaction CC5, CC6) ──────────────────────

  /** The context window the HUD and compaction measure against; undefined when unknown. */
  private contextLimit(entry: HttpSessionEntry): number | undefined {
    return entry.brand === 'ollama'
      ? (entry.ollamaRuntime?.numCtx ?? entry.numCtx ?? this.contextWindow())
      : entry.contextLength
  }

  private compactionSettings(): CompactionSettings {
    try {
      return {
        enabled: settingsService.get('chat.compaction.httpEnabled'),
        triggerRatio: settingsService.get('chat.compaction.httpTriggerRatio'),
        keepToolTurns: settingsService.get('chat.compaction.httpKeepToolTurns')
      }
    } catch {
      // settings not readable: compaction stays on at its defaults
      return { enabled: true, triggerRatio: 0.78, keepToolTurns: 4 }
    }
  }

  private budget(entry: HttpSessionEntry): TokenBudget {
    return {
      contextLimit: this.contextLimit(entry),
      charsPerToken: entry.charsPerToken,
      overheadChars: entry.overheadChars
    }
  }

  /** What one request sends (Stage 1 pruning past 60%), noted for calibration. */
  private replayView(entry: HttpSessionEntry, messages: ChatMessage[]): ChatMessage[] {
    const settings = this.compactionSettings()
    const view = settings.enabled
      ? replayView(messages, this.budget(entry), settings.keepToolTurns)
      : messages
    entry.lastSentChars = requestChars(view, entry.overheadChars)
    return view
  }

  /** Stage 2 at a turn's start, once the pruned history still passes the trigger ratio. */
  private async autoCheckpoint(entry: HttpSessionEntry): Promise<void> {
    const settings = this.compactionSettings()
    const budget = this.budget(entry)
    if (!settings.enabled || !budget.contextLimit) return
    const view = replayView(entry.history, budget, settings.keepToolTurns)
    if (estimateHistoryTokens(view, budget) < budget.contextLimit * settings.triggerRatio) return
    await this.checkpoint(entry, 'auto')
  }

  /**
   * Fold the older turns into a checkpoint (Stage 2), emitting
   * `agent:compaction` started → completed (or failed). Never throws: a
   * failure leaves the history as it was and the turn goes ahead.
   */
  private async checkpoint(
    entry: HttpSessionEntry,
    trigger: CompactionTrigger,
    focus?: string
  ): Promise<void> {
    const { conversationId, brand } = entry
    let started = false
    try {
      const outcome = await runCheckpoint(
        {
          messages: entry.history,
          isUserTurn: (m) => entry.userTurns.has(m),
          budget: this.budget(entry),
          trigger,
          ...(focus && { focus }),
          minKeepTurns: trigger === 'manual' ? 1 : 2,
          onStart: () => {
            started = true
            this.emit(entry, {
              type: 'agent:compaction',
              message: 'Compacting context…',
              compactionPhase: 'started',
              compactionTrigger: trigger
            })
            recordCheckpoint('info', 'context checkpoint started', {
              conversationId,
              brand,
              trigger,
              phase: 'started'
            })
          }
        },
        {
          summarize: (prompt) =>
            summarizeCheckpoint(prompt, brand === 'ollama' ? `ollama:${entry.model}` : undefined),
          persist: ({ tailTurn, ...rest }) => {
            const ref = entry.userTurns.get(tailTurn)
            return ref ? saveCheckpoint(conversationId, { tailTurn: ref, ...rest }) : null
          }
        }
      )
      if (outcome.status === 'skipped') {
        if (started) throw new Error(outcome.reason)
        if (trigger === 'manual') {
          recordCheckpoint('info', 'context checkpoint skipped', {
            conversationId,
            brand,
            trigger,
            phase: 'skipped'
          })
        }
        return
      }
      this.emit(entry, {
        type: 'agent:compaction',
        message: 'Context compacted',
        compactionPhase: 'completed',
        compactionTrigger: trigger,
        compactionPreTokens: outcome.preTokens,
        compactionPostTokens: outcome.postTokens,
        compactionSummary: outcome.summary,
        ...(outcome.checkpointId && { compactionCheckpointId: outcome.checkpointId })
      })
      recordCheckpoint(outcome.fallback ? 'warn' : 'info', 'context checkpoint completed', {
        conversationId,
        brand,
        trigger,
        phase: 'completed',
        preTokens: outcome.preTokens,
        postTokens: outcome.postTokens,
        fallback: outcome.fallback
      })
      slog('checkpoint', conversationId, {
        trigger,
        preTokens: outcome.preTokens,
        postTokens: outcome.postTokens,
        stored: !!outcome.checkpointId,
        fallback: outcome.fallback
      })
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      if (started) {
        this.emit(entry, {
          type: 'agent:compaction',
          message: 'Context compaction failed',
          compactionPhase: 'failed',
          compactionTrigger: trigger,
          compactionError: error
        })
      }
      recordCheckpoint('warn', 'context checkpoint failed', {
        conversationId,
        brand,
        trigger,
        phase: 'failed',
        error
      })
    }
  }

  /**
   * Compact now (`/compact [focus]`): a turn of its own that folds the older
   * turns into a checkpoint. False while a turn runs; a reason when there is
   * nothing to fold yet.
   */
  compact(conversationId: string, focus?: string): boolean | string {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead || entry.abort) return false
    if (!planCheckpoint(entry.history, (m) => entry.userTurns.has(m), this.budget(entry), 1)) {
      return 'This chat has no earlier turns to compact yet.'
    }
    const controller = new AbortController()
    entry.abort = controller
    this.emit(entry, { type: 'turn:start', message: '', model: entry.model })
    void this.turnRuntime(entry)
      .then(() => this.checkpoint(entry, 'manual', focus?.trim() || undefined))
      .catch((err: unknown) => {
        // checkpoint() never throws; this is the runtime lookup, which only sizes the window
        console.warn('[http-agentic] compaction runtime lookup failed', err)
      })
      .finally(() => {
        this.endTurn(entry, controller, '')
        entry.idle.reset()
      })
    return true
  }

  /**
   * A checkpoint summary edited from its divider: store it and, when it is
   * the one the live session stands on, swap it into the history too.
   */
  updateCheckpoint(conversationId: string, checkpointId: string, summary: string): boolean {
    const text = summary.trim()
    if (!text) return false
    const saved = editCheckpoint(conversationId, checkpointId, text)
    if (!saved) return false
    const entry = this.sessions.get(conversationId)
    // Only the newest checkpoint stands in the history; an older one is history itself.
    if (entry && !entry.dead && latestCheckpointId(conversationId) === checkpointId) {
      replaceCheckpointSummary(entry.history, text)
    }
    slog('checkpoint-edit', conversationId, { checkpointId })
    return true
  }

  /** Switch a live session to the marker grammar (tools, prompt, and history). */
  private fallBackToMarkers(entry: HttpSessionEntry): void {
    entry.capabilities = toolLessCapabilities(entry.brand)
    flattenToolHistory(entry.history)
    this.refreshKleronGate(entry)
  }

  /** The workspace's other folders the chat may use; a gated run stays in its own. */
  private extraRoots(entry: HttpSessionEntry): string[] {
    return entry.toolGate ? [] : getAdditionalWorkspaceDirs(entry)
  }

  /** Recompute the gate from current settings and swap in the matching system prompt. */
  private refreshKleronGate(entry: HttpSessionEntry): void {
    entry.kleronGate = this.kleronGateFor(
      entry.capabilities,
      entry.hub,
      entry.cwd,
      entry.conversationId,
      toolRoot(entry)
    )
    const prompt = this.buildSystemPrompt(
      entry.kleronGate,
      entry.capabilities,
      entry.cwd,
      entry.conversationId,
      this.extraRoots(entry)
    )
    // The base prompt is the leading system message; a checkpoint or plan
    // block may lead instead (a hydrated history), and stays.
    const head = entry.history[0]
    if (
      head?.role === 'system' &&
      !isCheckpointMessage(head) &&
      !head.content.startsWith(HttpAgenticSession.PLAN_SENTINEL)
    ) {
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

  /**
   * Hand the turn in flight an owner instruction (a steered Familiar run). The
   * loop takes it before its next provider call, so it lands between tool
   * calls; an answer that came first gets another round. False when no turn is
   * running, so the caller sends it as the next turn instead.
   */
  steer(conversationId: string, text: string): boolean {
    const entry = this.sessions.get(conversationId)
    if (!entry || entry.dead || !entry.abort || entry.abort.signal.aborted) return false
    entry.steers.push(text)
    slog('steer', conversationId, { pending: entry.steers.length })
    return true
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
  ): Promise<ToolResult> {
    const toolName = call.function.name
    const tool = getTool(toolName)

    let input: Record<string, unknown>
    try {
      input = call.function.arguments ? JSON.parse(call.function.arguments) : {}
    } catch {
      // surfaced: the model's malformed arguments come back to it as the tool's error result
      const content = `Invalid JSON arguments for '${toolName}': ${call.function.arguments}`
      this.emitToolResult(entry, call.id, content, true)
      return { content, isError: true }
    }

    // A gated run decides every call here first, Kleron's own tools included
    // (moving a card to done is `never` for a Familiar).
    if (entry.toolGate) {
      const verdict = entry.toolGate.decide({
        tool: toolName,
        input,
        cwd: entry.cwd,
        toolUseId: call.id
      })
      if (!verdict.allow) {
        this.emitToolResult(entry, call.id, verdict.reason, true)
        return { content: verdict.reason, isError: true }
      }
    }

    if (isKleronTool(toolName)) {
      // Only what the catalog offered: a marker directive or a guessed name must
      // not reach a tool the mode or a feature toggle hides.
      const kleronTool = getKleronTool(toolName)
      if (!entry.kleronGate || !kleronTool || !exposesKleronTool(kleronTool, entry.kleronGate)) {
        return { content: `The ${toolName} tool is not available in this session.`, isError: true }
      }
      // Self-gating, self-emitting — the handler owns its rich-UI events; we just
      // thread the context and return the result text for the model's history.
      return dispatchKleronTool(toolName, input, this.kleronCtx(entry))
    }

    // Block configured project checks in-process before the permission card so the user
    // is never prompted for a command the check guard immediately refuses (C7).
    if (tool?.surface === 'shell-cmd' && !entry.toolGate) {
      const command = typeof input.command === 'string' ? input.command : undefined
      if (command) {
        const refusal = checkBlockedShellCommand({
          command,
          conversationId: entry.conversationId,
          projectRoot: toolRoot(entry),
          cwd: entry.cwd
        })
        if (refusal) {
          this.emitToolResult(entry, call.id, refusal, true)
          return { content: refusal, isError: true }
        }
      }
    }

    // Mutating tools gate FIRST so a denied tool never shows a misleading
    // edited/ran chip. The renderer auto-allows per Auto mode / always-allow.
    // A gated run's tool gate already decided, and no card may override it.
    if (tool?.mutating && !entry.toolGate) {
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
      input = await attachWriteFileBeforeSnapshot(input, {
        cwd: entry.cwd,
        extraRoots: this.extraRoots(entry)
      })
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

    const result = await dispatchToolCall(toolName, input, {
      cwd: entry.cwd,
      extraRoots: this.extraRoots(entry),
      signal
    })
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
      projectRoot: entry.projectRoot,
      spaceRoot: entry.spaceRoot,
      hub: entry.hub,
      cwd: entry.cwd,
      emit: (partial) => this.emit(entry, partial),
      // A gated run's tool gate already decided the call (`runTool`).
      requestDecision: entry.toolGate ? gatedRunDecision : (req) => this.requestDecision(entry, req)
    }
  }

  /**
   * Block on a permission card. Not detachable: this loop calls tool handlers
   * in-process, so there is no MCP client request timeout to duck under, and
   * the tool result carries the answer directly instead of a replayed turn.
   * Backs both the core-tool consumer gate (`requestPermission`) and the
   * self-gating Kleron tool handlers (via `kleronCtx`).
   */
  private requestDecision(
    entry: HttpSessionEntry,
    request: KleronDecisionRequest
  ): Promise<PermissionDecision> {
    return requestKleronDecision({
      conversationId: entry.conversationId,
      emit: (partial) => this.emit(entry, partial),
      request
    })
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
      // surfaced: a denial whose message becomes the tool's error result (also covers a cancelled prompt)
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
      ...clipToolResult(content),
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

  stop(conversationId: string, reason: SessionStopReason): void {
    const entry = this.sessions.get(conversationId)
    if (!entry) return
    recordSessionStop({
      conversationId,
      reason,
      lifetimeMs: Date.now() - entry.startedAt,
      turnRunning: !!entry.abort
    })
    entry.dead = true
    entry.idle.clear()
    kleronMcpInteractionBroker.cancelByConversation(conversationId, 'Session ended')
    clearKleronToolConversation(conversationId)
    entry.abort?.abort()
    this.sessions.delete(conversationId)
    if (entry.sessionId) this.keepHistory(entry.sessionId, entry.history)

    // Mirror the stream-session finalize: a session-end agent:complete closes
    // the chat message, plus a terminal:exit for any terminal-view listeners.
    this.emit(entry, { type: 'agent:complete', message: 'Session ended' })
    broadcast('terminal:exit', { id: entry.terminalId, exitCode: 0 })
  }

  isAlive(conversationId: string): boolean {
    return this.sessions.isAlive(conversationId)
  }

  /**
   * A gated run's session id (its kept history's key). Chats have none: the
   * endpoints are stateless and multi-turn is replay.
   */
  getSessionId(conversationId: string): string | undefined {
    return this.sessions.get(conversationId)?.sessionId
  }

  /** Asked to resume a history this process no longer has, so it started empty. */
  lostResume(conversationId: string): boolean {
    return this.sessions.get(conversationId)?.lostResume ?? false
  }

  private keepHistory(sessionId: string, history: ChatMessage[]): void {
    closeOpenToolCalls(history)
    this.kept.delete(sessionId)
    this.kept.set(sessionId, history)
    for (const oldest of this.kept.keys()) {
      if (this.kept.size <= KEPT_HISTORIES) break
      this.kept.delete(oldest)
    }
  }

  stopAll(): void {
    for (const conversationId of this.sessions.ids()) this.stop(conversationId, 'app-quit')
  }

  // ── Synthetic StreamEvent emission (mirrors KleronMcpService.emit) ──────────

  private emit(entry: HttpSessionEntry, partial: Omit<StreamEvent, 'agentId' | 'timestamp'>): void {
    const event: StreamEvent = {
      ...partial,
      agentId: entry.terminalId,
      agentLabel: partial.agentLabel ?? entry.agentLabel,
      timestamp: Date.now()
    }
    queueBroadcast('parser:event', event)
  }

  // ── Idle timer — sole expiry mechanism; mirrors Codex (same setting) ────────

  private idleTimerFor(conversationId: string, terminalId: string): IdleTimer {
    return this.sessions.idleTimer(conversationId, {
      timeoutMs: () => settingsService.get('chat.claudeSessionIdleTimeoutMinutes') * 60 * 1000,
      // Don't expire while a blocking MCP interaction awaits the user (the loop
      // is legitimately idle then) — re-arm and wait for the answer instead.
      busy: () => kleronMcpInteractionBroker.hasPendingFor(conversationId),
      onExpire: () => {
        slog('idle-timeout', conversationId, {
          timeoutMinutes: settingsService.get('chat.claudeSessionIdleTimeoutMinutes')
        })
        broadcast('stream:idle-end', { conversationId, terminalId })
        this.stop(conversationId, 'idle')
      }
    })
  }
}

export const httpAgenticSession = new HttpAgenticSession()
