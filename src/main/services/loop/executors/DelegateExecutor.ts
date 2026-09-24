// =============================================================================
// DelegateExecutor — cheap local Task steps + guard LLM-judge (LM-08).
// =============================================================================
// Routes low-cost node executions through the existing DelegateJobService queue
// (start / await / status / cancel). Guard-judge dispatches wrap a rubric prompt
// and parse a structured continue|stop|escalate verdict for GuardEngine (LM-10).
// =============================================================================

import { ulid } from 'ulid'
import type {
  ExecHandle,
  ExecStatus,
  ExecStatusKind,
  Executor,
  IterationRecord,
  IterationRecordStatus,
  JudgeVerdict,
  LoopNodeKind,
  NodeExecution
} from '../../../../shared/loop'
import { LOOP_EXECUTOR_IDS } from '../../../../shared/loop'
import { DelegateIdError, parseDelegateId } from '../../delegate/delegateId'
import type {
  DelegateEmit,
  DelegateJobService,
  DelegateJobSnapshot
} from '../../delegate/DelegateJobService'
import type { DelegateRunResult } from '../../delegate/runners'
import type { DelegateEscalation } from '../../delegate/router/resolveDelegate'
import type { RouteDecision } from '../../../../shared/delegate/route'

/** Minimal job-queue surface DelegateExecutor needs (DelegateJobService-compatible). */
export interface DelegateJobQueue {
  start(params: {
    conversationId: string
    emit: DelegateEmit
    model: string
    prompt: string
    files?: string[]
    wikiDocs?: string[]
    timeoutSeconds?: number
    cwd?: string
    route?: RouteDecision
    escalation?: DelegateEscalation
  }): string
  await(
    conversationId: string,
    jobId: string,
    timeoutSeconds?: number
  ): Promise<DelegateRunResult | null>
  status(conversationId: string, jobId?: string): DelegateJobSnapshot | DelegateJobSnapshot[] | null
  cancel(conversationId: string, jobId: string): boolean
}

/** What the executor resolves before a run; the prompt and preload feed the router. */
export interface DelegateModelRequest {
  judge?: boolean
  prompt: string
  files?: string[]
  wikiDocs?: string[]
  cwd?: string
  signal?: AbortSignal
}

/** A bare id, or a router pick carrying its route (see `resolveDelegateModel`). */
export type DelegateModelResolution =
  | string
  | null
  | { id: string; route?: RouteDecision; escalation?: DelegateEscalation }

export type DelegateModelResolver = (
  explicit: string | undefined,
  req: DelegateModelRequest
) => DelegateModelResolution | Promise<DelegateModelResolution>

export interface DelegateExecutorDeps {
  jobs?: DelegateJobQueue
  /**
   * Resolve the brand-qualified delegate id (`ollama:qwen3:8b`). An omitted
   * model goes through the same path as `kleron_delegate`: router when on,
   * else the default delegate.
   */
  resolveModel?: DelegateModelResolver
  resolveCwd?: () => string
  now?: () => Date
  mintId?: () => string
  /** No-op emit by default — Ouro runs do not need chat task chrome. */
  emit?: DelegateEmit
}

interface JobState {
  handle: ExecHandle
  conversationId: string
  jobId: string
  status: ExecStatus
  iteration: IterationRecord
}

const JUDGE_VERDICTS: readonly JudgeVerdict[] = ['continue', 'stop', 'escalate'] as const

const JUDGE_JSON_HINT =
  'Respond with ONLY one JSON object (no markdown fences, no prose) of the form:\n' +
  '{"verdict":"continue"|"stop"|"escalate","reason":"<short explanation>"}'

/** True when NodeExecution.context asks for a guard-judge turn (LM-10). */
export function isJudgeExecution(execution: NodeExecution): boolean {
  const ctx = execution.context
  if (!ctx) return false
  if (ctx.judge === true || ctx.role === 'judge' || ctx.mode === 'judge') return true
  return typeof ctx.rubric === 'string' && ctx.rubric.trim().length > 0
}

/**
 * Build the prompt handed to the delegate for a guard-judge turn.
 * Embeds the rubric + allowed verdicts and demands structured JSON.
 */
export function buildJudgePrompt(
  execution: NodeExecution,
  allowed: readonly JudgeVerdict[] = JUDGE_VERDICTS
): string {
  const rubric =
    (typeof execution.context?.rubric === 'string' && execution.context.rubric.trim()) ||
    execution.prompt.trim()
  const allowedList = (allowed.length > 0 ? allowed : JUDGE_VERDICTS).join(' | ')
  const extras: string[] = []
  const ctx = execution.context
  if (ctx) {
    if (typeof ctx.input === 'string' && ctx.input.trim()) extras.push(ctx.input.trim())
    if (typeof ctx.priorOutput === 'string' && ctx.priorOutput.trim()) {
      extras.push(`Prior output:\n${ctx.priorOutput.trim()}`)
    }
    if (typeof ctx.summary === 'string' && ctx.summary.trim()) {
      extras.push(`Summary:\n${ctx.summary.trim()}`)
    }
  }

  const parts = [
    'You are a loop guard judge. Evaluate the situation against the rubric.',
    JUDGE_JSON_HINT,
    `Allowed verdicts: ${allowedList}`,
    `Rubric:\n${rubric}`
  ]
  if (extras.length > 0) parts.push(`Context:\n${extras.join('\n\n')}`)
  // When rubric came from context, still include the raw prompt as situation text.
  if (
    typeof execution.context?.rubric === 'string' &&
    execution.context.rubric.trim() &&
    execution.prompt.trim() &&
    execution.prompt.trim() !== execution.context.rubric.trim()
  ) {
    parts.push(`Situation:\n${execution.prompt.trim()}`)
  }
  return parts.join('\n\n')
}

export interface ParsedJudgeVerdict {
  verdict: JudgeVerdict
  reason: string
}

/**
 * Parse a delegate response into `{ verdict, reason }` for GuardEngine (LM-10).
 * Accepts a bare JSON object, a fenced ```json block, or a free-text line that
 * contains an allowed verdict token.
 */
export function parseJudgeVerdict(
  text: string,
  allowed: readonly JudgeVerdict[] = JUDGE_VERDICTS
): ParsedJudgeVerdict | null {
  const allowedSet = new Set(allowed.length > 0 ? allowed : JUDGE_VERDICTS)
  const trimmed = text.trim()
  if (!trimmed) return null

  const tryObject = (raw: string): ParsedJudgeVerdict | null => {
    try {
      const parsed = JSON.parse(raw) as { verdict?: unknown; reason?: unknown }
      if (typeof parsed.verdict !== 'string') return null
      const verdict = parsed.verdict.trim().toLowerCase() as JudgeVerdict
      if (!allowedSet.has(verdict)) return null
      const reason =
        typeof parsed.reason === 'string' && parsed.reason.trim()
          ? parsed.reason.trim()
          : `Judge returned ${verdict}`
      return { verdict, reason }
    } catch {
      return null
    }
  }

  const direct = tryObject(trimmed)
  if (direct) return direct

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced?.[1]) {
    const fromFence = tryObject(fenced[1].trim())
    if (fromFence) return fromFence
  }

  const embedded = trimmed.match(/\{[\s\S]*"verdict"\s*:\s*"(continue|stop|escalate)"[\s\S]*\}/i)
  if (embedded?.[0]) {
    const fromEmbed = tryObject(embedded[0])
    if (fromEmbed) return fromEmbed
  }

  for (const verdict of JUDGE_VERDICTS) {
    if (!allowedSet.has(verdict)) continue
    const re = new RegExp(`\\b${verdict}\\b`, 'i')
    if (re.test(trimmed)) {
      return { verdict, reason: trimmed.slice(0, 240) }
    }
  }
  return null
}

function composeTaskPrompt(execution: NodeExecution): string {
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

function allowedVerdictsFrom(execution: NodeExecution): JudgeVerdict[] {
  const raw = execution.context?.allowedVerdicts
  if (!Array.isArray(raw)) return [...JUDGE_VERDICTS]
  const out = raw.filter(
    (v): v is JudgeVerdict =>
      typeof v === 'string' && (JUDGE_VERDICTS as readonly string[]).includes(v)
  )
  return out.length > 0 ? out : [...JUDGE_VERDICTS]
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const out = value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
  return out.length > 0 ? out : undefined
}

function toIterationStatus(kind: ExecStatusKind): IterationRecordStatus {
  if (kind === 'done') return 'done'
  if (kind === 'cancelled') return 'cancelled'
  if (kind === 'failed') return 'failed'
  if (kind === 'pending') return 'awaiting-remote'
  return 'running'
}

function isCancelledResult(result: DelegateRunResult): boolean {
  const err = (result.error ?? '').toLowerCase()
  return err.includes('cancel')
}

/** Lazy so vitest can import this module without loading electron. */
function defaultJobs(): DelegateJobQueue {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('../../delegate').delegateJobService as DelegateJobService
}

/**
 * Ouro's resolver over `resolveDelegateModel`: a judge turn is pinned to
 * `ouro.judgeModel` when set, exactly like an explicit id; anything else
 * without a model routes (router on) or takes the default delegate.
 */
export function createOuroModelResolver(deps: {
  judgeModel: () => string
  resolve: (opts: {
    explicit?: string
    prompt: string
    files?: string[]
    wikiDocs?: string[]
    cwd?: string
    signal?: AbortSignal
  }) => Promise<DelegateModelResolution>
}): DelegateModelResolver {
  return (explicit, req) => {
    const pinned = explicit?.trim() || (req.judge ? deps.judgeModel().trim() : '') || undefined
    return deps.resolve({
      explicit: pinned,
      prompt: req.prompt,
      files: req.files,
      wikiDocs: req.wikiDocs,
      cwd: req.cwd,
      signal: req.signal
    })
  }
}

/** Lazy so vitest can import this module without loading electron. */
const defaultResolveModel: DelegateModelResolver = (explicit, req) => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { settingsService } = require('../../SettingsService') as {
    settingsService: { get: (key: string) => unknown }
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { resolveDelegateModel } = require('../../delegate') as {
    resolveDelegateModel: Parameters<typeof createOuroModelResolver>[0]['resolve']
  }
  return createOuroModelResolver({
    judgeModel: () => String(settingsService.get('ouro.judgeModel') ?? ''),
    resolve: resolveDelegateModel
  })(explicit, req)
}

function defaultResolveCwd(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getCurrentProjectPath } = require('../../projectState') as {
      getCurrentProjectPath: () => string | null
    }
    return getCurrentProjectPath() ?? ''
  } catch {
    return ''
  }
}

export class DelegateExecutor implements Executor {
  readonly id = LOOP_EXECUTOR_IDS.DELEGATE

  private readonly jobs: DelegateJobQueue
  private readonly resolveModel: DelegateModelResolver
  private readonly resolveCwd: () => string
  private readonly now: () => Date
  private readonly mintId: () => string
  private readonly emit: DelegateEmit

  private readonly states = new Map<string, JobState>()

  constructor(deps: DelegateExecutorDeps = {}) {
    this.jobs = deps.jobs ?? defaultJobs()
    this.resolveModel = deps.resolveModel ?? defaultResolveModel
    this.resolveCwd = deps.resolveCwd ?? defaultResolveCwd
    this.now = deps.now ?? (() => new Date())
    this.mintId = deps.mintId ?? (() => ulid())
    this.emit = deps.emit ?? (() => {})
  }

  /** IterationRecord produced by the last completed dispatch for this handle. */
  getIterationRecord(handleId: string): IterationRecord | null {
    return this.states.get(handleId)?.iteration ?? null
  }

  async dispatch(execution: NodeExecution): Promise<ExecHandle> {
    const handleId = `${this.id}:${execution.runId}:${execution.nodeId}:${execution.iteration}:${this.mintId()}`
    const conversationId = `ouro-delegate-${execution.runId}`
    const handle: ExecHandle = { id: handleId, executorId: this.id }
    const judge = isJudgeExecution(execution)
    const nodeKind: LoopNodeKind = judge ? 'guard' : 'task'
    const startedAt = this.now().toISOString()
    const allowed = allowedVerdictsFrom(execution)

    const iteration: IterationRecord = {
      id: this.mintId(),
      runId: execution.runId,
      iteration: execution.iteration,
      nodeId: execution.nodeId,
      nodeKind,
      startedAt,
      status: 'running',
      executorId: this.id
    }
    const status: ExecStatus = { handleId, status: 'running' }
    const state: JobState = {
      handle,
      conversationId,
      jobId: '',
      status,
      iteration
    }
    this.states.set(handleId, state)

    const finish = (kind: ExecStatusKind, patch?: Partial<ExecStatus>): void => {
      const endedAt = this.now().toISOString()
      status.status = kind
      if (patch?.output !== undefined) status.output = patch.output
      if (patch?.summary !== undefined) status.summary = patch.summary
      if (patch?.tokensUsed !== undefined) status.tokensUsed = patch.tokensUsed
      if (patch?.costUsd !== undefined) status.costUsd = patch.costUsd
      if (patch?.error !== undefined) status.error = patch.error

      iteration.endedAt = endedAt
      iteration.status = toIterationStatus(kind)
      iteration.output = status.output
      iteration.summary = status.summary
      iteration.tokensUsed = status.tokensUsed
      iteration.costUsd = status.costUsd
      iteration.error = status.error
    }

    if (execution.signal?.aborted) {
      finish('cancelled', { error: 'Cancelled before start' })
      return handle
    }

    const explicitModel =
      execution.agentId?.trim() ||
      (typeof execution.context?.model === 'string' ? execution.context.model.trim() : '') ||
      undefined

    const prompt = judge ? buildJudgePrompt(execution, allowed) : composeTaskPrompt(execution)
    const cwd =
      (typeof execution.context?.cwd === 'string' && execution.context.cwd.trim()) ||
      this.resolveCwd()
    const files = stringArray(execution.context?.files)
    const wikiDocs = stringArray(execution.context?.wikiDocs)
    const timeoutSeconds =
      typeof execution.context?.timeoutSeconds === 'number' && execution.context.timeoutSeconds > 0
        ? execution.context.timeoutSeconds
        : undefined

    let model: string | null
    let routed: Exclude<DelegateModelResolution, string | null> | null = null
    try {
      const resolved = await this.resolveModel(explicitModel, {
        judge,
        prompt,
        files,
        wikiDocs,
        cwd: cwd || undefined,
        signal: execution.signal
      })
      if (resolved && typeof resolved === 'object') routed = resolved
      model = routed ? routed.id : (resolved as string | null)
      if (model) parseDelegateId(model)
    } catch (err) {
      const message =
        err instanceof DelegateIdError
          ? err.message
          : err instanceof Error
            ? err.message
            : String(err)
      finish('failed', { error: message })
      return handle
    }

    if (!model) {
      finish('failed', {
        error:
          'No delegate model configured. Pass agentId as "<brand>:<model>" ' +
          '(e.g. "ollama:qwen3:8b"), set ouro.judgeModel / agents.delegator.defaultDelegate, ' +
          'or fill the router ladder.'
      })
      return handle
    }

    if (execution.signal?.aborted) {
      finish('cancelled', { error: 'Cancelled before start' })
      return handle
    }

    const onAbort = (): void => {
      if (state.jobId) this.jobs.cancel(conversationId, state.jobId)
    }
    execution.signal?.addEventListener('abort', onAbort, { once: true })

    try {
      const jobId = this.jobs.start({
        conversationId,
        emit: this.emit,
        model,
        prompt,
        ...(files ? { files } : {}),
        ...(wikiDocs ? { wikiDocs } : {}),
        ...(timeoutSeconds ? { timeoutSeconds } : {}),
        ...(cwd ? { cwd } : {}),
        ...(routed?.route ? { route: routed.route } : {}),
        ...(routed?.escalation ? { escalation: routed.escalation } : {})
      })
      state.jobId = jobId
      handle.remoteId = jobId

      if (execution.signal?.aborted) {
        this.jobs.cancel(conversationId, jobId)
        finish('cancelled', { error: 'Cancelled' })
        return handle
      }

      const result = await this.jobs.await(conversationId, jobId, timeoutSeconds)
      if (!result) {
        finish('failed', { error: `Unknown delegate job: ${jobId}` })
        return handle
      }

      const tokens =
        (result.inputTokens ?? 0) + (result.outputTokens ?? 0) > 0
          ? (result.inputTokens ?? 0) + (result.outputTokens ?? 0)
          : undefined
      const output = result.text?.trim() || undefined

      if (!result.success) {
        if (isCancelledResult(result) || execution.signal?.aborted) {
          finish('cancelled', {
            error: result.error ?? 'Cancelled',
            ...(output ? { output } : {})
          })
          return handle
        }
        finish('failed', {
          error: result.error ?? 'Delegate job failed',
          ...(output ? { output } : {}),
          ...(tokens ? { tokensUsed: tokens } : {}),
          ...(typeof result.costUsd === 'number' ? { costUsd: result.costUsd } : {})
        })
        return handle
      }

      if (judge) {
        const parsed = parseJudgeVerdict(result.text, allowed)
        if (!parsed) {
          finish('failed', {
            error: `Judge response was not a usable verdict (expected ${allowed.join('|')})`,
            output,
            ...(tokens ? { tokensUsed: tokens } : {}),
            ...(typeof result.costUsd === 'number' ? { costUsd: result.costUsd } : {})
          })
          return handle
        }
        iteration.verdict = parsed.verdict
        iteration.reason = parsed.reason
        finish('done', {
          output,
          summary: `${parsed.verdict}: ${parsed.reason}`.slice(0, 240),
          ...(tokens ? { tokensUsed: tokens } : {}),
          ...(typeof result.costUsd === 'number' ? { costUsd: result.costUsd } : {})
        })
        return handle
      }

      finish('done', {
        output,
        summary: output ? output.slice(0, 240) : undefined,
        ...(tokens ? { tokensUsed: tokens } : {}),
        ...(typeof result.costUsd === 'number' ? { costUsd: result.costUsd } : {})
      })
      return handle
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      finish('failed', { error: message })
      return handle
    } finally {
      execution.signal?.removeEventListener('abort', onAbort)
    }
  }

  async poll(handle: ExecHandle): Promise<ExecStatus> {
    const state = this.states.get(handle.id)
    if (!state) {
      return { handleId: handle.id, status: 'failed', error: `Unknown handle: ${handle.id}` }
    }

    // While still running, refresh from the live job snapshot when available.
    if (state.status.status === 'running' && state.jobId) {
      const snap = this.jobs.status(state.conversationId, state.jobId)
      if (snap && !Array.isArray(snap)) {
        if (snap.status === 'queued' || snap.status === 'running') {
          return { ...state.status }
        }
      }
    }

    return { ...state.status, filesChanged: state.status.filesChanged?.slice() }
  }

  async cancel(handle: ExecHandle): Promise<void> {
    const state = this.states.get(handle.id)
    if (!state) return
    if (state.jobId) {
      this.jobs.cancel(state.conversationId, state.jobId)
    }
    if (state.status.status === 'running' || state.status.status === 'pending') {
      state.status.status = 'cancelled'
      state.status.error = state.status.error ?? 'Cancelled'
      state.iteration.status = 'cancelled'
      state.iteration.error = state.status.error
      state.iteration.endedAt = state.iteration.endedAt ?? this.now().toISOString()
    }
  }
}

/** Factory with production defaults (shared delegateJobService + settings). */
export function createDelegateExecutor(deps: DelegateExecutorDeps = {}): DelegateExecutor {
  return new DelegateExecutor(deps)
}
