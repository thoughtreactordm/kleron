// =============================================================================
// LocalAgentExecutor — run a Task node on a local CLI / in-process brand (LM-07).
// =============================================================================
// Wraps AgentSessionService (claude / openai→codex / cursor / http-agentic).
// Dispatch awaits the turn (sync from the runtime's POV), aggregates StreamEvents
// into ExecStatus + IterationRecord, and cancel → interrupt the live session.
// =============================================================================

import { ulid } from 'ulid'
import type {
  ExecHandle,
  ExecStatus,
  ExecStatusKind,
  Executor,
  IterationRecord,
  IterationRecordStatus,
  NodeExecution
} from '../../../../shared/loop'
import { LOOP_EXECUTOR_IDS, OURO_CONVERSATION_PREFIX } from '../../../../shared/loop'
import type { AgentBrand } from '../../../../shared/adapters/types'
import type { StreamEvent } from '../../../../shared/streamEvents'
import type { AgentSessionStartOpts } from '../../AgentSessionService'
import type { ClaudePermissionMode, PermissionDecision } from '../../ClaudeStreamSession'

/** Minimal session surface LocalAgentExecutor needs (AgentSessionService-compatible). */
export interface LocalAgentSession {
  start(opts: AgentSessionStartOpts): Promise<string>
  sendUser(conversationId: string, text: string): boolean
  interrupt(conversationId: string): void
  stop(conversationId: string): void
  setPermissionMode?(conversationId: string, mode: ClaudePermissionMode): boolean
  respondToPermission?(conversationId: string, decision: PermissionDecision): boolean
}

export type StreamEventListener = (events: StreamEvent[]) => void

export interface LocalAgentExecutorDeps {
  sessions?: LocalAgentSession
  /** Project cwd for the spawned session. Defaults to the active project path. */
  resolveCwd?: () => string
  /** Subscribe to StreamEvent batches. Defaults to tapping `parser:event` broadcasts. */
  onStreamEvents?: (listener: StreamEventListener) => () => void
  now?: () => Date
  mintId?: () => string
  /** Permission mode applied after start so loop turns do not hang on prompts. */
  permissionMode?: ClaudePermissionMode
}

interface ResolvedAgent {
  brand: AgentBrand
  model?: string
  label: string
}

interface JobState {
  handle: ExecHandle
  conversationId: string
  status: ExecStatus
  iteration: IterationRecord
  /** In-flight abort controller for cancel() while dispatch is awaiting. */
  abort?: AbortController
}

const LOCAL_BRANDS: ReadonlySet<AgentBrand> = new Set([
  'claude',
  'openai',
  'cursor',
  'ollama',
  'openrouter',
  'vercel-gateway',
  'kimi',
  'antigravity'
])

function isAgentBrand(value: string): value is AgentBrand {
  return LOCAL_BRANDS.has(value as AgentBrand)
}

/** Lazy so vitest can import this module without loading electron. */
function defaultSessions(): LocalAgentSession {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('../../AgentSessionService').agentSessionService as LocalAgentSession
}

function defaultResolveCwd(): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { getCurrentProjectPath } = require('../../projectState') as {
    getCurrentProjectPath: () => string | null
  }
  return getCurrentProjectPath() ?? ''
}

function defaultOnStreamEvents(listener: StreamEventListener): () => void {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { onBroadcast } = require('../../windowBroadcast') as {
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
 * Resolve TaskNode.agentId (+ optional context overrides) into a brand/model.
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

  // Unknown id — treat as a Claude model string.
  return { brand: 'claude', model: ctxModel || raw, label: ctxLabel || raw }
}

function composePrompt(execution: NodeExecution): string {
  const ctx = execution.context
  if (!ctx) return execution.prompt

  const extras: string[] = []
  if (typeof ctx.input === 'string' && ctx.input.trim()) extras.push(ctx.input.trim())
  if (typeof ctx.priorOutput === 'string' && ctx.priorOutput.trim()) {
    extras.push(`Prior output:\n${ctx.priorOutput.trim()}`)
  }
  if (extras.length === 0) return execution.prompt
  return `${execution.prompt}\n\n${extras.join('\n\n')}`
}

function terminalIdFor(conversationId: string): string {
  return `stream:${conversationId}`
}

function toIterationStatus(kind: ExecStatusKind): IterationRecordStatus {
  if (kind === 'done') return 'done'
  if (kind === 'cancelled') return 'cancelled'
  if (kind === 'failed') return 'failed'
  if (kind === 'pending') return 'awaiting-remote'
  return 'running'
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
  readonly id = LOOP_EXECUTOR_IDS.LOCAL_AGENT

  private readonly sessions: LocalAgentSession
  private readonly resolveCwd: () => string
  private readonly onStreamEvents: (listener: StreamEventListener) => () => void
  private readonly now: () => Date
  private readonly mintId: () => string
  private readonly permissionMode: ClaudePermissionMode

  private readonly jobs = new Map<string, JobState>()

  constructor(deps: LocalAgentExecutorDeps = {}) {
    this.sessions = deps.sessions ?? defaultSessions()
    this.resolveCwd = deps.resolveCwd ?? defaultResolveCwd
    this.onStreamEvents = deps.onStreamEvents ?? defaultOnStreamEvents
    this.now = deps.now ?? (() => new Date())
    this.mintId = deps.mintId ?? (() => ulid())
    this.permissionMode = deps.permissionMode ?? 'bypassPermissions'
  }

  /** IterationRecord produced by the last completed dispatch for this handle. */
  getIterationRecord(handleId: string): IterationRecord | null {
    return this.jobs.get(handleId)?.iteration ?? null
  }

  async dispatch(execution: NodeExecution): Promise<ExecHandle> {
    const handleId = `${this.id}:${execution.runId}:${execution.nodeId}:${execution.iteration}:${this.mintId()}`
    const conversationId = `${OURO_CONVERSATION_PREFIX}${handleId}`
    const handle: ExecHandle = { id: handleId, executorId: this.id }
    const startedAt = this.now().toISOString()
    const agent = resolveLocalAgent(execution.agentId, execution.context)
    const terminalId = terminalIdFor(conversationId)

    const jobAbort = new AbortController()
    const iteration: IterationRecord = {
      id: this.mintId(),
      runId: execution.runId,
      iteration: execution.iteration,
      nodeId: execution.nodeId,
      nodeKind: 'task',
      startedAt,
      status: 'running',
      executorId: this.id
    }
    const status: ExecStatus = { handleId, status: 'running' }
    const job: JobState = { handle, conversationId, status, iteration, abort: jobAbort }
    this.jobs.set(handleId, job)

    const outputChunks: string[] = []
    const filesChanged = new Set<string>()
    let tokensUsed = 0
    let costUsd = 0
    let summary: string | undefined
    let turnError: string | undefined
    let terminalKind: ExecStatusKind | null = null

    const finish = (kind: ExecStatusKind, error?: string): void => {
      if (terminalKind) return
      terminalKind = kind
      const endedAt = this.now().toISOString()
      const output = outputChunks.join('').trim() || undefined
      status.status = kind
      status.output = output
      status.summary = summary ?? (output ? output.slice(0, 240) : undefined)
      if (tokensUsed > 0) status.tokensUsed = tokensUsed
      if (costUsd > 0) status.costUsd = costUsd
      if (filesChanged.size > 0) status.filesChanged = [...filesChanged]
      if (error || turnError) status.error = error || turnError

      iteration.endedAt = endedAt
      iteration.status = toIterationStatus(kind)
      iteration.output = status.output
      iteration.summary = status.summary
      iteration.tokensUsed = status.tokensUsed
      iteration.costUsd = status.costUsd
      iteration.filesChanged = status.filesChanged
      iteration.error = status.error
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

        if (event.type === 'agent:reasoning' || event.type === 'agent:thinking') {
          const chunk = event.content ?? event.message
          if (chunk) outputChunks.push(chunk)
        } else if (event.type === 'agent:usage' || event.type === 'agent:cost-update') {
          const inTok = event.turnInputTokens ?? event.inputTokens ?? 0
          const outTok = event.turnOutputTokens ?? event.outputTokens ?? 0
          if (inTok + outTok > 0) tokensUsed = inTok + outTok
          const cost = event.turnCostUsd ?? event.costUsd
          if (typeof cost === 'number' && cost > 0) costUsd = cost
        } else if (event.type === 'agent:file-edit') {
          const path = extractFilePath(event.toolInput)
          if (path) filesChanged.add(path)
        } else if (event.type === 'agent:permission-request' && event.permission) {
          // Loop turns must not hang on interactive prompts — auto-allow.
          this.sessions.respondToPermission?.(conversationId, {
            requestId: event.permission.requestId,
            behavior: 'allow',
            updatedInput: event.permission.toolInput
          })
        } else if (event.type === 'turn:end') {
          if (event.message) summary = event.message
          if (event.message === 'interrupted') finish('cancelled')
          else finish('done')
          settle()
        } else if (event.type === 'agent:error') {
          turnError = event.message || 'Agent error'
          finish('failed', turnError)
          settle()
        } else if (event.type === 'agent:complete') {
          finish('done')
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

      await this.sessions.start({
        conversationId,
        cwd,
        model: agent.model,
        effort: execution.effort,
        brand: agent.brand,
        agentLabel: agent.label
      })

      this.sessions.setPermissionMode?.(conversationId, this.permissionMode)

      const prompt = composePrompt(execution)
      const sent = this.sessions.sendUser(conversationId, prompt)
      if (!sent) {
        finish('failed', 'Session rejected sendUser (dead or turn in flight)')
        return handle
      }

      await turnDone

      if (!terminalKind) finish('failed', 'Turn did not complete')
      return handle
    } catch (err) {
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
    }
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
      job.iteration.status = 'cancelled'
      job.iteration.error = job.status.error
      job.iteration.endedAt = job.iteration.endedAt ?? this.now().toISOString()
    }
  }
}

/** Factory with production defaults (AgentSessionService + parser:event tap). */
export function createLocalAgentExecutor(deps: LocalAgentExecutorDeps = {}): LocalAgentExecutor {
  return new LocalAgentExecutor(deps)
}
