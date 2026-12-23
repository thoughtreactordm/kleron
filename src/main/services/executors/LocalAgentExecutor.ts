// =============================================================================
// LocalAgentExecutor — run a one-shot turn on a local CLI / in-process brand (LM-07).
// =============================================================================
// Wraps AgentSessionService (claude / openai→codex / cursor / http-agentic).
// Dispatch awaits the turn (sync from the caller's POV), aggregates StreamEvents
// into ExecStatus, and cancel → interrupt the live session.
// =============================================================================

import { ulid } from 'ulid'
import type {
  ExecHandle,
  ExecStatus,
  ExecStatusKind,
  ExecutionRequest,
  Executor
} from '../../../shared/executors'
import { EXECUTOR_IDS, EXECUTOR_SESSION_PREFIX } from '../../../shared/executors'
import { ADAPTERS, canSteerLive } from '../../../shared/adapters'
import type { AgentBrand } from '../../../shared/adapters/types'
import { BRAND_CAPABILITY, type CapabilityId } from '../../../shared/capabilities'
import type { StreamEvent } from '../../../shared/streamEvents'
import type { AgentSessionStartOpts } from '../AgentSessionService'
import {
  modeSkipsHost,
  TOOL_GATE_BRANDS,
  type ClaudePermissionMode,
  type PermissionDecision
} from '../../../shared/permissions'
import { gatedRunPromptNote } from '../toolGate'
import type { SessionStopReason } from '../../../shared/sessionStop'

/** Minimal session surface LocalAgentExecutor needs (AgentSessionService-compatible). */
export interface LocalAgentSession {
  start(opts: AgentSessionStartOpts): Promise<string>
  sendUser(conversationId: string, text: string): boolean
  interrupt(conversationId: string): void
  stop(conversationId: string, reason: SessionStopReason): void
  setPermissionMode?(conversationId: string, mode: ClaudePermissionMode): boolean
  respondToPermission?(conversationId: string, decision: PermissionDecision): boolean
  /** The session couldn't resume the one asked for and started empty (Cursor). */
  lostResume?(conversationId: string): boolean
  /** Return false for immediate fallback, or call rejected before turn end for async refusal. */
  steer?(conversationId: string, text: string, rejected?: () => void): boolean
}

export type StreamEventListener = (events: StreamEvent[]) => void

export interface LocalAgentExecutorDeps {
  sessions?: LocalAgentSession
  /** Project cwd for the spawned session. Defaults to the active project path. */
  resolveCwd?: () => string
  /** Subscribe to StreamEvent batches. Defaults to tapping `parser:event` broadcasts. */
  onStreamEvents?: (listener: StreamEventListener) => () => void
  mintId?: () => string
  /**
   * Permission mode applied after start so executor turns do not hang on
   * prompts. A request's own `permissionHandler` / `permissionMode` wins.
   */
  permissionMode?: ClaudePermissionMode
}

export interface ResolvedAgent {
  brand: AgentBrand
  model?: string
  label: string
}

interface JobState {
  handle: ExecHandle
  runId: string
  conversationId: string
  status: ExecStatus
  /** In-flight abort controller for cancel() while dispatch is awaiting. */
  abort?: AbortController
  /** Queue an owner instruction for the next turn, while dispatch is awaiting (`steer`). */
  steer?: (text: string, interrupt: boolean) => boolean
}

function isAgentBrand(v: string): v is AgentBrand {
  return Object.hasOwn(ADAPTERS, v)
}

/** Lazy so vitest can import this module without loading electron. */
function defaultSessions(): LocalAgentSession {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('../AgentSessionService').agentSessionService as LocalAgentSession
}

function defaultResolveCwd(): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { getCurrentProjectPath } = require('../projectState') as {
    getCurrentProjectPath: () => string | null
  }
  return getCurrentProjectPath() ?? ''
}

function defaultOnStreamEvents(listener: StreamEventListener): () => void {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { onBroadcast } = require('../windowBroadcast') as {
    onBroadcast: (listener: (channel: string, args: unknown[]) => void) => () => void
  }
  return onBroadcast((channel, args) => {
    if (channel !== 'parser:event') return
    const batch = args[0]
    if (!Array.isArray(batch)) return
    listener(batch as StreamEvent[])
  })
}

export interface FallbackBrandInput {
  /** Configured `chat.defaultModel` (e.g. `'claude-sonnet'`, `'codex-gpt-5.4'`, `'ollama:qwen3:8b'`). */
  defaultModel?: string
  /** Last probed CLI capabilities, or `null` when detection has not run yet. */
  capabilities?: Partial<Record<CapabilityId, { available: boolean }>> | null
  /** Cached Ollama model names, or `null` when Ollama has not been queried yet. */
  ollamaModels?: readonly string[] | null
}

/**
 * Pick a fallback brand when an agent id is omitted or unrecognized:
 * 1. The configured `chat.defaultModel`'s brand, unless detection proved it unavailable.
 * 2. The first CLI brand detected as available on this machine.
 * 3. `'ollama'` when cached local models exist.
 * 4. `null` when detection ran and found no available provider (callers surface a clear error).
 * 5. `'claude'` only when detection has not run yet and no default model was configured.
 */
export function pickFallbackBrand(input: FallbackBrandInput): AgentBrand | null {
  const configuredBrand = input.defaultModel?.trim()
    ? knownLocalAgent(input.defaultModel)?.brand
    : undefined

  const isAvailable = (brand: AgentBrand): boolean | null => {
    const capId = BRAND_CAPABILITY[brand as keyof typeof BRAND_CAPABILITY]
    if (!capId) {
      if (brand === 'ollama' && input.ollamaModels && input.ollamaModels.length === 0) return false
      return true
    }
    if (!input.capabilities) return null
    if (capId in input.capabilities) return input.capabilities[capId]?.available === true
    return null
  }

  if (configuredBrand && isAvailable(configuredBrand) !== false) {
    return configuredBrand
  }

  if (input.capabilities) {
    for (const [brand, capId] of Object.entries(BRAND_CAPABILITY)) {
      if (input.capabilities[capId as CapabilityId]?.available === true) {
        return brand as AgentBrand
      }
    }
  }

  if (input.ollamaModels && input.ollamaModels.length > 0) {
    return 'ollama'
  }

  return input.capabilities ? null : 'claude'
}

/** Lazy so vitest can import this module without loading electron. */
function defaultFallbackBrand(): AgentBrand | null {
  let defaultModel: string | undefined
  let capabilities: FallbackBrandInput['capabilities'] = null
  let ollamaModels: readonly string[] | null = null
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { settingsService } = require('../SettingsService') as {
      settingsService?: { get?: (key: string) => unknown }
    }
    const configured = settingsService?.get?.('chat.defaultModel')
    if (typeof configured === 'string') defaultModel = configured
  } catch {
    // settings unavailable in isolated tests: fall through to capabilities
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { cachedCapabilities } = require('../CapabilityService') as {
      cachedCapabilities?: () => FallbackBrandInput['capabilities']
    }
    capabilities = cachedCapabilities?.() ?? null
  } catch {
    // capability service unavailable in isolated tests
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { ollamaService } = require('../OllamaService') as {
      ollamaService?: { cachedModelNames?: () => string[] | null }
    }
    ollamaModels = ollamaService?.cachedModelNames?.() ?? null
  } catch {
    // ollama service unavailable in isolated tests
  }
  return pickFallbackBrand({ defaultModel, capabilities, ollamaModels })
}

/**
 * Resolve an agent id (+ optional context overrides) into a brand/model.
 * Accepts bare brands, `<brand>:<model>`, or catalog-style ids (`claude-opus-4.8`).
 * When `agentId` is omitted or unrecognized, falls back to the configured/available
 * brand rather than blindly assuming `'claude'`, and throws if no provider is available.
 */
export function resolveLocalAgent(
  agentId: string | undefined,
  context?: Record<string, unknown>,
  fallbackBrand?: AgentBrand | null
): ResolvedAgent {
  const ctxBrand = typeof context?.brand === 'string' ? context.brand.trim() : ''
  const ctxModel = typeof context?.model === 'string' ? context.model.trim() : ''
  const ctxLabel = typeof context?.agentLabel === 'string' ? context.agentLabel.trim() : ''

  if (ctxBrand && isAgentBrand(ctxBrand)) {
    return {
      brand: ctxBrand,
      ...(ctxModel ? { model: ctxModel } : {}),
      label: ctxLabel || ctxModel || ctxBrand
    }
  }

  const raw = agentId?.trim() ?? ''
  if (raw) {
    const known = matchAgent(raw, ctxModel, ctxLabel)
    if (known) return known
  }

  const fallback = fallbackBrand !== undefined ? fallbackBrand : defaultFallbackBrand()
  if (!fallback) {
    throw new Error(
      raw
        ? `Unknown agent "${raw}" and no installed CLI or Ollama provider is available.`
        : 'No agent was specified and no installed CLI or Ollama provider is available.'
    )
  }

  if (!raw) {
    return {
      brand: fallback,
      ...(ctxModel ? { model: ctxModel } : {}),
      label: ctxLabel || ctxModel || fallback
    }
  }

  // Unknown id — route to the configured/available fallback brand as a model string.
  return { brand: fallback, model: ctxModel || raw, label: ctxLabel || raw }
}

/**
 * `resolveLocalAgent`'s rules without its Claude fallback: null for an id no
 * rule knows, which Familiar refuses rather than run as a Claude model string.
 */
export function knownLocalAgent(agentId: string): ResolvedAgent | null {
  const raw = agentId.trim()
  return raw ? matchAgent(raw, '', '') : null
}

function matchAgent(raw: string, ctxModel: string, ctxLabel: string): ResolvedAgent | null {
  if (isAgentBrand(raw)) {
    return {
      brand: raw,
      ...(ctxModel ? { model: ctxModel } : {}),
      label: ctxLabel || raw
    }
  }

  const colon = raw.indexOf(':')
  if (colon > 0) {
    const brand = raw.slice(0, colon)
    const model = raw.slice(colon + 1).trim()
    if (isAgentBrand(brand) && model) {
      return { brand, model: ctxModel || model, label: ctxLabel || raw }
    }
  }

  // Catalog-style AgentConfig ids from the renderer picker.
  if (raw.startsWith('codex-') || raw.startsWith('gpt-')) {
    const model = ctxModel || (raw.startsWith('codex-') ? raw.slice('codex-'.length) : raw)
    return { brand: 'openai', model, label: ctxLabel || raw }
  }
  if (raw.startsWith('cursor-')) {
    const stripped = raw.slice('cursor-'.length)
    // Cursor's Claude catalog IDs drop the `claude-` prefix and use dots (`cursor-opus-5.5`
    // → `claude-opus-5-5`, `cursor-sonnet` → `claude-sonnet-4-6`).
    const inferred =
      stripped === 'sonnet'
        ? 'claude-sonnet-4-6'
        : /^(?:opus|sonnet|haiku|fable)(?:-|$)/.test(stripped)
          ? `claude-${stripped.replace(/\./g, '-')}`
          : stripped
    return {
      brand: 'cursor',
      model: ctxModel || inferred,
      label: ctxLabel || raw
    }
  }
  if (raw.startsWith('ollama-') || raw.startsWith('ollama/')) {
    return {
      brand: 'ollama',
      model: ctxModel || raw.replace(/^ollama[-/]/, ''),
      label: ctxLabel || raw
    }
  }
  if (raw.startsWith('openrouter-') || raw.startsWith('openrouter/')) {
    return {
      brand: 'openrouter',
      model: ctxModel || raw.replace(/^openrouter[-/]/, ''),
      label: ctxLabel || raw
    }
  }
  if (raw.startsWith('kimi-') || raw.startsWith('kimi/')) {
    return {
      brand: 'kimi',
      model: ctxModel || raw.replace(/^kimi[-/]/, ''),
      label: ctxLabel || raw
    }
  }
  if (raw.startsWith('claude-') || raw === 'claude') {
    // Catalog ids use dots (`claude-opus-4.8`); CLI models use dashes.
    const model = ctxModel || (raw === 'claude' ? undefined : raw.replace(/\./g, '-'))
    return { brand: 'claude', ...(model ? { model } : {}), label: ctxLabel || raw }
  }

  return null
}

function terminalIdFor(conversationId: string): string {
  return `stream:${conversationId}`
}

function extractFilePath(toolInput: unknown): string | undefined {
  if (!toolInput || typeof toolInput !== 'object') return undefined
  const rec = toolInput as Record<string, unknown>
  for (const key of ['file_path', 'filePath', 'path', 'target_file']) {
    const v = rec[key]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return undefined
}

/** What a run needs from its session, beyond the start options. */
interface RunPolicy {
  gated: boolean
  permissionMode: ClaudePermissionMode
  permissionHandler?: ExecutionRequest['permissionHandler']
  toolGate?: ExecutionRequest['toolGate']
}

/**
 * One dispatch's turn state: what the session's stream reported (output,
 * usage, files, session id) and how the run ended. `turnDone` resolves once
 * it has ended (or been cancelled).
 */
class LocalRun {
  readonly status: ExecStatus
  readonly turnDone: Promise<void>

  private readonly terminalId: string
  private readonly segments = new Map<string, number>()
  private readonly outputChunks: string[] = []
  private readonly filesChanged = new Set<string>()
  // Per-turn usage (Claude, Cursor, HTTP) adds up over a steered run's turns;
  // a session total (Codex) is already the whole run.
  private readonly usage = {
    doneTokens: 0,
    doneCost: 0,
    turnTokens: 0,
    turnCost: 0,
    tokens: 0,
    cost: 0
  }
  private creditsUsed = 0
  private summary: string | undefined
  private turnError: string | undefined
  private terminalKind: ExecStatusKind | null = null
  // Owner instructions for the next turn. They go in when a turn ends, never
  // into a turn in flight (as chat's queue), so one turn:end is one turn. A
  // brand whose loop takes one between tool calls (HTTP) gets it in the turn
  // itself, and the turn runs on with it. Before the prompt is sent there is
  // no turn to interrupt: they go with it.
  private readonly steers: string[] = []
  private prompted = false
  private resolveTurn!: () => void

  constructor(
    private readonly sessions: LocalAgentSession,
    handleId: string,
    private readonly conversationId: string,
    private readonly agent: ResolvedAgent,
    private readonly policy: RunPolicy
  ) {
    this.status = { handleId, status: 'running' }
    this.terminalId = terminalIdFor(conversationId)
    this.turnDone = new Promise<void>((resolve) => {
      this.resolveTurn = resolve
    })
  }

  get ended(): boolean {
    return this.terminalKind !== null
  }

  finish(kind: ExecStatusKind, error?: string): void {
    if (this.terminalKind) return
    this.terminalKind = kind
    const { status, usage } = this
    const output = this.outputChunks.join('').trim() || undefined
    status.status = kind
    status.output = output
    status.summary = this.summary ?? (output ? output.slice(0, 240) : undefined)
    const tokensUsed = Math.max(usage.tokens, usage.doneTokens + usage.turnTokens)
    const costUsd = Math.max(usage.cost, usage.doneCost + usage.turnCost)
    if (tokensUsed > 0) status.tokensUsed = tokensUsed
    if (costUsd > 0) status.costUsd = costUsd
    if (this.creditsUsed > 0) status.creditsUsed = this.creditsUsed
    if (this.filesChanged.size > 0) status.filesChanged = [...this.filesChanged]
    if (error || this.turnError) status.error = error || this.turnError
  }

  /** Let `dispatch` stop waiting on the turn. */
  settle(): void {
    this.resolveTurn()
  }

  /** {@link LocalAgentExecutor.steer} for this run. */
  steer(text: string, interrupt: boolean): boolean {
    if (this.terminalKind) return false
    const position = this.steers.length
    if (
      !interrupt &&
      this.prompted &&
      this.sessions.steer?.(this.conversationId, text, () => this.steers.splice(position, 0, text))
    )
      return true
    this.steers.push(text)
    if (interrupt && this.prompted) this.sessions.interrupt(this.conversationId)
    return true
  }

  /** The prompt is going out: steers that came in before it go with it. */
  takeEarlySteers(): string[] {
    this.prompted = true
    return this.steers.splice(0)
  }

  readonly onEvents: StreamEventListener = (events) => {
    for (const event of events) {
      if (event.agentId === this.terminalId) this.onEvent(event)
    }
  }

  private onEvent(event: StreamEvent): void {
    // The CLI's own id, so a later chat can fork this session (spec-familiar Q6).
    if ((event.type === 'agent:started' || event.type === 'turn:start') && event.sessionId) {
      this.status.sessionId = event.sessionId
    }

    switch (event.type) {
      case 'agent:reasoning':
      case 'agent:thinking': {
        const chunk = event.content ?? event.message
        if (event.segmentId) {
          const index = this.segments.get(event.segmentId) ?? this.outputChunks.length
          this.segments.set(event.segmentId, index)
          this.outputChunks[index] =
            (event.replaceSegment ? '' : (this.outputChunks[index] ?? '')) + chunk
        } else if (chunk) this.outputChunks.push(chunk)
        return
      }
      case 'agent:usage':
      case 'agent:cost-update':
        return this.onUsage(event)
      case 'agent:file-edit': {
        const path = extractFilePath(event.toolInput)
        if (path) this.filesChanged.add(path)
        return
      }
      case 'agent:permission-request':
        // Executor turns must not hang on interactive prompts — auto-allow.
        // A gated run's session answers them through its handler or gate instead.
        if (event.permission && !this.policy.gated) {
          this.sessions.respondToPermission?.(this.conversationId, {
            requestId: event.permission.requestId,
            behavior: 'allow',
            updatedInput: event.permission.toolInput
          })
        }
        return
      case 'agent:tool-result':
        return this.checkGateCovered(event)
      case 'turn:end':
        return this.onTurnEnd(event)
      case 'agent:error':
        this.turnError = event.message || 'Agent error'
        this.finish('failed', this.turnError)
        return this.settle()
      case 'agent:complete':
        this.finish('done')
        return this.settle()
    }
  }

  private onUsage(event: StreamEvent): void {
    const { usage } = this
    const perTurn = event.turnInputTokens != null || event.turnOutputTokens != null
    const inTok = (perTurn ? event.turnInputTokens : event.inputTokens) ?? 0
    const outTok = (perTurn ? event.turnOutputTokens : event.outputTokens) ?? 0
    if (inTok + outTok > 0) usage[perTurn ? 'turnTokens' : 'tokens'] = inTok + outTok
    if (typeof event.turnCostUsd === 'number') {
      if (event.turnCostUsd > 0) usage.turnCost = event.turnCostUsd
    } else if (typeof event.costUsd === 'number' && event.costUsd > 0) {
      usage.cost = event.costUsd
    }
    // Session-wide, and a dispatch is one session.
    if (typeof event.creditsUsed === 'number' && event.creditsUsed > 0) {
      this.creditsUsed = event.creditsUsed
    }
  }

  /**
   * A gated run's tool that the gate never decided means its pre-tool hook
   * isn't firing (fail-open): kill the run, don't continue. A failed call may
   * never have reached the hook (bad input is refused before it); a tool that
   * ran ungated and succeeded always shows up here.
   */
  private checkGateCovered(event: StreamEvent): void {
    const { toolGate } = this.policy
    if (!toolGate || event.isError || toolGate.covers(event.callId, event.toolName)) return
    const breach =
      `Stopped: ${this.agent.label} ran a tool (${event.callId ?? 'no call id'}) that ` +
      "Kleron's policy gate never decided, so its pre-tool hook is not firing. " +
      'The run was killed rather than continue ungated.'
    console.warn(
      `[LocalAgentExecutor] gate-breach ${JSON.stringify({ handleId: this.status.handleId, brand: this.agent.brand, callId: event.callId })}`
    )
    this.sessions.stop(this.conversationId, 'job-ended')
    this.finish('failed', breach)
    this.settle()
  }

  private onTurnEnd(event: StreamEvent): void {
    this.segments.clear()
    const { usage } = this
    if (event.message) this.summary = event.message
    usage.doneTokens += usage.turnTokens
    usage.doneCost += usage.turnCost
    usage.turnTokens = usage.turnCost = 0
    if (this.steers.length) {
      // The run isn't over: the owner's instructions are its next turn.
      if (this.sessions.sendUser(this.conversationId, this.steers.splice(0).join('\n\n'))) return
      this.finish('failed', "Session rejected the owner's instruction (dead or turn in flight)")
    } else if (event.message === 'interrupted') this.finish('cancelled')
    else this.finish('done')
    this.settle()
  }
}

export class LocalAgentExecutor implements Executor {
  readonly id = EXECUTOR_IDS.LOCAL_AGENT

  private readonly sessions: LocalAgentSession
  private readonly resolveCwd: () => string
  private readonly onStreamEvents: (listener: StreamEventListener) => () => void
  private readonly mintId: () => string
  private readonly permissionMode: ClaudePermissionMode

  private readonly jobs = new Map<string, JobState>()

  constructor(deps: LocalAgentExecutorDeps = {}) {
    this.sessions = deps.sessions ?? defaultSessions()
    this.resolveCwd = deps.resolveCwd ?? defaultResolveCwd
    this.onStreamEvents = deps.onStreamEvents ?? defaultOnStreamEvents
    this.mintId = deps.mintId ?? (() => ulid())
    this.permissionMode = deps.permissionMode ?? 'bypassPermissions'
  }

  async dispatch(execution: ExecutionRequest): Promise<ExecHandle> {
    const { permissionHandler, toolGate } = execution
    const gated = !!permissionHandler || !!toolGate
    const permissionMode = execution.permissionMode ?? (gated ? 'default' : this.permissionMode)
    // Never raise a gated run's mode silently (spec-familiar D18).
    if (gated && modeSkipsHost(permissionMode)) {
      throw new Error(`A gated run can't use ${permissionMode} mode`)
    }
    const agent = resolveLocalAgent(execution.agentId, execution.context)
    // A brand whose tool calls no gate can hold (D22). Antigravity is in on agy acp (WS40-10).
    if (toolGate && !TOOL_GATE_BRANDS.has(agent.brand)) {
      throw new Error(`${agent.label} can't run a gated run: no gate can hold its tool calls`)
    }

    const handleId = `${this.id}:${execution.runId}:${this.mintId()}`
    const conversationId = `${EXECUTOR_SESSION_PREFIX}${handleId}`
    const handle: ExecHandle = { id: handleId, executorId: this.id }

    const policy: RunPolicy = { gated, permissionMode, permissionHandler, toolGate }
    const run = new LocalRun(this.sessions, handleId, conversationId, agent, policy)
    const jobAbort = new AbortController()
    const job: JobState = {
      handle,
      runId: execution.runId,
      conversationId,
      status: run.status,
      abort: jobAbort
    }
    if (canSteerLive(agent.brand)) job.steer = (text, interrupt) => run.steer(text, interrupt)
    this.jobs.set(handleId, job)

    const unsubscribe = this.onStreamEvents(run.onEvents)

    const onExternalAbort = (): void => {
      this.sessions.interrupt(conversationId)
      jobAbort.abort()
    }
    execution.signal?.addEventListener('abort', onExternalAbort, { once: true })
    const onJobAbort = (): void => {
      this.sessions.interrupt(conversationId)
      if (!run.ended) run.finish('cancelled', 'Cancelled')
      run.settle()
    }
    jobAbort.signal.addEventListener('abort', onJobAbort, { once: true })

    try {
      if (execution.signal?.aborted || jobAbort.signal.aborted) {
        run.finish('cancelled', 'Cancelled before start')
        return handle
      }

      if (!(await this.startAndPrompt(run, execution, agent, policy, conversationId))) {
        run.finish('failed', 'Session rejected sendUser (dead or turn in flight)')
        return handle
      }

      await run.turnDone

      if (!run.ended) run.finish('failed', 'Turn did not complete')
      return handle
    } catch (err) {
      // surfaced: finish('failed') reports the error on the execution
      const message = err instanceof Error ? err.message : String(err)
      run.finish('failed', message)
      run.settle()
      return handle
    } finally {
      unsubscribe()
      execution.signal?.removeEventListener('abort', onExternalAbort)
      jobAbort.signal.removeEventListener('abort', onJobAbort)
      try {
        this.sessions.stop(conversationId, 'job-ended')
      } catch {
        // best-effort cleanup
      }
      delete job.abort
      delete job.steer
    }
  }

  /**
   * Start the run's session (resuming the one asked for, if any) and send the
   * first prompt. A resume the session couldn't honour gets the fallback
   * prompt with the whole context, in a fresh session if need be. False when
   * no session took the prompt.
   */
  private async startAndPrompt(
    run: LocalRun,
    execution: ExecutionRequest,
    agent: ResolvedAgent,
    policy: RunPolicy,
    conversationId: string
  ): Promise<boolean> {
    const { permissionHandler, toolGate, permissionMode } = policy
    const cwd =
      (typeof execution.context?.cwd === 'string' && execution.context.cwd.trim()) ||
      this.resolveCwd()

    const start = async (resumeSessionId?: string): Promise<void> => {
      await this.sessions.start({
        conversationId,
        cwd,
        projectRoot: execution.projectRoot,
        model: agent.model,
        effort: execution.effort,
        brand: agent.brand,
        agentLabel: agent.label,
        ...(resumeSessionId && { resumeSessionId }),
        ...(permissionHandler && { permissionHandler }),
        ...(toolGate && { toolGate })
      })
      this.sessions.setPermissionMode?.(conversationId, permissionMode)
    }
    const note = toolGate && gatedRunPromptNote(agent.brand)
    const withNote = (body: string): string => [...(note ? [note] : []), body].join('\n\n')

    const resume = execution.resume
    await start(resume?.sessionId)
    const early = run.takeEarlySteers()
    // A brand that reports its session at start (Kiro) and couldn't load the
    // old one, or one that knew it was gone (Cursor), is already in a new
    // session: it needs the whole context.
    const lost =
      !!resume &&
      ((!!run.status.sessionId && run.status.sessionId !== resume.sessionId) ||
        !!this.sessions.lostResume?.(conversationId))
    const sent = this.sessions.sendUser(
      conversationId,
      [withNote(lost ? resume.fallbackPrompt : execution.prompt), ...early].join('\n\n')
    )
    if (sent || !resume || lost) return sent

    // The session didn't come back: a fresh one gets the context in its prompt.
    try {
      this.sessions.stop(conversationId, 'superseded')
    } catch {
      // already gone
    }
    await start()
    return this.sessions.sendUser(
      conversationId,
      [withNote(resume.fallbackPrompt), ...early].join('\n\n')
    )
  }

  /**
   * Queue an owner instruction for `runId`'s dispatch in flight: it goes in
   * as the session's next turn when the live one ends, which `interrupt`
   * makes happen now. Only brands with `liveSteer` take one.
   */
  steer(runId: string, text: string, opts: { interrupt?: boolean } = {}): boolean {
    for (const job of this.jobs.values()) {
      if (job.runId === runId && job.steer) return job.steer(text, !!opts.interrupt)
    }
    return false
  }

  async poll(handle: ExecHandle): Promise<ExecStatus> {
    const job = this.jobs.get(handle.id)
    if (!job) {
      return { handleId: handle.id, status: 'failed', error: `Unknown handle: ${handle.id}` }
    }
    return { ...job.status, filesChanged: job.status.filesChanged?.slice() }
  }

  async cancel(handle: ExecHandle): Promise<void> {
    const job = this.jobs.get(handle.id)
    if (!job) return
    if (job.abort && !job.abort.signal.aborted) {
      job.abort.abort()
    }
    try {
      this.sessions.interrupt(job.conversationId)
    } catch {
      // ignore
    }
    if (job.status.status === 'running' || job.status.status === 'pending') {
      job.status.status = 'cancelled'
      job.status.error = job.status.error ?? 'Cancelled'
    }
  }
}
