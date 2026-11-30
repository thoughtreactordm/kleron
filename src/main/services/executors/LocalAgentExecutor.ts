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
import type { StreamEvent } from '../../../shared/streamEvents'
import type { AgentSessionStartOpts } from '../AgentSessionService'
import {
  modeSkipsHost,
  TOOL_GATE_BRANDS,
  type ClaudePermissionMode,
  type PermissionDecision
} from '../../../shared/permissions'
import { gatedRunPromptNote } from '../toolGate'

/** Minimal session surface LocalAgentExecutor needs (AgentSessionService-compatible). */
export interface LocalAgentSession {
  start(opts: AgentSessionStartOpts): Promise<string>
  sendUser(conversationId: string, text: string): boolean
  interrupt(conversationId: string): void
  stop(conversationId: string): void
  setPermissionMode?(conversationId: string, mode: ClaudePermissionMode): boolean
  respondToPermission?(conversationId: string, decision: PermissionDecision): boolean
  /** The session couldn't resume the one asked for and started empty (Cursor). */
  lostResume?(conversationId: string): boolean
  /** Hand the turn in flight an instruction between tool calls; false when it can't (HTTP brands). */
  steer?(conversationId: string, text: string): boolean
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

/**
 * Resolve an agent id (+ optional context overrides) into a brand/model.
 * Accepts bare brands, `<brand>:<model>`, or catalog-style ids (`claude-opus-4.8`).
 */
export function resolveLocalAgent(
  agentId: string | undefined,
  context?: Record<string, unknown>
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

  const raw = agentId?.trim() || 'claude'
  const known = matchAgent(raw, ctxModel, ctxLabel)
  if (known) return known

  // Unknown id — treat as a Claude model string.
  return { brand: 'claude', model: ctxModel || raw, label: ctxLabel || raw }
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
    return {
      brand: 'cursor',
      model: ctxModel || raw.slice('cursor-'.length),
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

/** Claude's init `apiKeySource` when it runs on the env key Kleron set. */
export const API_KEY_SOURCE = 'ANTHROPIC_API_KEY'

/** Why an API-billed run was stopped: its CLI isn't on the key. */
function apiBillingMismatch(source: string | undefined): string {
  const on =
    source === 'none'
      ? 'your Claude subscription login'
      : source
        ? `credentials from "${source}"`
        : 'credentials it never reported'
  return (
    `Stopped: this run bills Claude to API credits, but the CLI started on ${on}, ` +
    'not the Anthropic API key. The run was killed rather than bill anything else.'
  )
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
    // WS31-25: only Claude bills API credits, and only once its init proves it.
    const billsApi = execution.billing === 'api'
    if (billsApi && agent.brand !== 'claude') {
      throw new Error(`${agent.label} can't bill Anthropic API credits; only Claude runs can`)
    }
    let billingConfirmed = !billsApi

    const handleId = `${this.id}:${execution.runId}:${this.mintId()}`
    const conversationId = `${EXECUTOR_SESSION_PREFIX}${handleId}`
    const handle: ExecHandle = { id: handleId, executorId: this.id }
    const terminalId = terminalIdFor(conversationId)

    const jobAbort = new AbortController()
    const status: ExecStatus = { handleId, status: 'running' }
    const job: JobState = {
      handle,
      runId: execution.runId,
      conversationId,
      status,
      abort: jobAbort
    }
    this.jobs.set(handleId, job)

    const outputChunks: string[] = []
    const filesChanged = new Set<string>()
    // Per-turn usage (Claude, Cursor, HTTP) adds up over a steered run's turns;
    // a session total (Codex) is already the whole run.
    const usage = { doneTokens: 0, doneCost: 0, turnTokens: 0, turnCost: 0, tokens: 0, cost: 0 }
    let creditsUsed = 0
    let summary: string | undefined
    let turnError: string | undefined
    let terminalKind: ExecStatusKind | null = null

    const finish = (kind: ExecStatusKind, error?: string): void => {
      if (terminalKind) return
      terminalKind = kind
      const output = outputChunks.join('').trim() || undefined
      status.status = kind
      status.output = output
      status.summary = summary ?? (output ? output.slice(0, 240) : undefined)
      const tokensUsed = Math.max(usage.tokens, usage.doneTokens + usage.turnTokens)
      const costUsd = Math.max(usage.cost, usage.doneCost + usage.turnCost)
      if (tokensUsed > 0) status.tokensUsed = tokensUsed
      if (costUsd > 0) status.costUsd = costUsd
      if (creditsUsed > 0) status.creditsUsed = creditsUsed
      if (filesChanged.size > 0) status.filesChanged = [...filesChanged]
      if (error || turnError) status.error = error || turnError
    }

    // Owner instructions for the next turn. They go in when a turn ends, never
    // into a turn in flight (as chat's queue), so one turn:end is one turn. A
    // brand whose loop takes one between tool calls (HTTP) gets it in the turn
    // itself, and the turn runs on with it. Before the prompt is sent there is
    // no turn to interrupt: they go with it.
    const steers: string[] = []
    let prompted = false
    if (canSteerLive(agent.brand)) {
      job.steer = (text, interrupt) => {
        if (terminalKind) return false
        if (!interrupt && prompted && this.sessions.steer?.(conversationId, text)) return true
        steers.push(text)
        if (interrupt && prompted) this.sessions.interrupt(conversationId)
        return true
      }
    }

    let resolveTurn!: () => void
    const turnDone = new Promise<void>((resolve) => {
      resolveTurn = resolve
    })
    const settle = (): void => {
      resolveTurn()
    }

    const onEvents: StreamEventListener = (events) => {
      for (const event of events) {
        if (event.agentId !== terminalId) continue

        // The CLI's own id, so a later chat can fork this session (spec-familiar Q6).
        if ((event.type === 'agent:started' || event.type === 'turn:start') && event.sessionId) {
          status.sessionId = event.sessionId
        }

        if (billsApi && (event.type === 'agent:started' || event.type === 'turn:start')) {
          if (event.apiKeySource === API_KEY_SOURCE) {
            billingConfirmed = true
          } else {
            // Never let an API-billed run draw on the subscription unannounced.
            this.sessions.stop(conversationId)
            finish('failed', apiBillingMismatch(event.apiKeySource))
            settle()
            continue
          }
        }

        if (event.type === 'agent:reasoning' || event.type === 'agent:thinking') {
          const chunk = event.content ?? event.message
          if (chunk) outputChunks.push(chunk)
        } else if (event.type === 'agent:usage' || event.type === 'agent:cost-update') {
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
            creditsUsed = event.creditsUsed
          }
        } else if (event.type === 'agent:file-edit') {
          const path = extractFilePath(event.toolInput)
          if (path) filesChanged.add(path)
        } else if (event.type === 'agent:permission-request' && event.permission && !gated) {
          // Executor turns must not hang on interactive prompts — auto-allow.
          // A gated run's session answers them through its handler or gate instead.
          this.sessions.respondToPermission?.(conversationId, {
            requestId: event.permission.requestId,
            behavior: 'allow',
            updatedInput: event.permission.toolInput
          })
        } else if (
          event.type === 'agent:tool-result' &&
          toolGate &&
          // A failed call may never have reached the hook (bad input is
          // refused before it); a tool that ran ungated and succeeded always
          // shows up here.
          !event.isError &&
          !toolGate.covers(event.callId, event.toolName)
        ) {
          // The hook never fired for this tool (fail-open): kill, don't continue.
          const breach =
            `Stopped: ${agent.label} ran a tool (${event.callId ?? 'no call id'}) that ` +
            "Kleron's policy gate never decided, so its pre-tool hook is not firing. " +
            'The run was killed rather than continue ungated.'
          console.warn(
            `[LocalAgentExecutor] gate-breach ${JSON.stringify({ handleId, brand: agent.brand, callId: event.callId })}`
          )
          this.sessions.stop(conversationId)
          finish('failed', breach)
          settle()
        } else if (event.type === 'turn:end') {
          if (event.message) summary = event.message
          usage.doneTokens += usage.turnTokens
          usage.doneCost += usage.turnCost
          usage.turnTokens = usage.turnCost = 0
          if (billingConfirmed && steers.length) {
            // The run isn't over: the owner's instructions are its next turn.
            if (this.sessions.sendUser(conversationId, steers.splice(0).join('\n\n'))) continue
            finish('failed', "Session rejected the owner's instruction (dead or turn in flight)")
          } else if (!billingConfirmed) finish('failed', apiBillingMismatch(undefined))
          else if (event.message === 'interrupted') finish('cancelled')
          else finish('done')
          settle()
        } else if (event.type === 'agent:error') {
          turnError = event.message || 'Agent error'
          finish('failed', turnError)
          settle()
        } else if (event.type === 'agent:complete') {
          if (!billingConfirmed) finish('failed', apiBillingMismatch(undefined))
          else finish('done')
          settle()
        }
      }
    }

    const unsubscribe = this.onStreamEvents(onEvents)

    const onExternalAbort = (): void => {
      this.sessions.interrupt(conversationId)
      jobAbort.abort()
    }
    execution.signal?.addEventListener('abort', onExternalAbort, { once: true })
    const onJobAbort = (): void => {
      this.sessions.interrupt(conversationId)
      if (!terminalKind) finish('cancelled', 'Cancelled')
      settle()
    }
    jobAbort.signal.addEventListener('abort', onJobAbort, { once: true })

    try {
      if (execution.signal?.aborted || jobAbort.signal.aborted) {
        finish('cancelled', 'Cancelled before start')
        return handle
      }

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
          ...(toolGate && { toolGate }),
          ...(execution.toolProfile && { toolProfile: execution.toolProfile }),
          ...(billsApi && { billing: 'api' as const })
        })
        this.sessions.setPermissionMode?.(conversationId, permissionMode)
      }
      const note = toolGate && gatedRunPromptNote(agent.brand)
      const withNote = (body: string): string => [...(note ? [note] : []), body].join('\n\n')

      const resume = execution.resume
      await start(resume?.sessionId)
      prompted = true
      // Steers that came in before the prompt go with it, in either session.
      const early = steers.splice(0)
      // A brand that reports its session at start (Kiro) and couldn't load the
      // old one, or one that knew it was gone (Cursor), is already in a new
      // session: it needs the whole context.
      const lost =
        !!resume &&
        ((!!status.sessionId && status.sessionId !== resume.sessionId) ||
          !!this.sessions.lostResume?.(conversationId))
      let sent = this.sessions.sendUser(
        conversationId,
        [withNote(lost ? resume.fallbackPrompt : execution.prompt), ...early].join('\n\n')
      )
      if (!sent && resume && !lost) {
        // The session didn't come back: a fresh one gets the context in its prompt.
        try {
          this.sessions.stop(conversationId)
        } catch {
          // already gone
        }
        await start()
        sent = this.sessions.sendUser(
          conversationId,
          [withNote(resume.fallbackPrompt), ...early].join('\n\n')
        )
      }
      if (!sent) {
        finish('failed', 'Session rejected sendUser (dead or turn in flight)')
        return handle
      }

      await turnDone

      if (!terminalKind) finish('failed', 'Turn did not complete')
      return handle
    } catch (err) {
      // surfaced: finish('failed') reports the error on the execution
      const message = err instanceof Error ? err.message : String(err)
      finish('failed', message)
      settle()
      return handle
    } finally {
      unsubscribe()
      execution.signal?.removeEventListener('abort', onExternalAbort)
      jobAbort.signal.removeEventListener('abort', onJobAbort)
      try {
        this.sessions.stop(conversationId)
      } catch {
        // best-effort cleanup
      }
      delete job.abort
      delete job.steer
    }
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

/** Factory with production defaults (AgentSessionService + parser:event tap). */
export function createLocalAgentExecutor(deps: LocalAgentExecutorDeps = {}): LocalAgentExecutor {
  return new LocalAgentExecutor(deps)
}
