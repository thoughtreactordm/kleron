// Runs cheap one-shot steps through the existing DelegateJobService queue (start, await, status,
// cancel).

import { ulid } from 'ulid'
import type {
  ExecHandle,
  ExecStatus,
  ExecStatusKind,
  Executor,
  ExecutionRequest
} from '../../../shared/executors'
import { EXECUTOR_IDS, EXECUTOR_SESSION_PREFIX } from '../../../shared/executors'
import { DelegateIdError, parseDelegateId } from '../delegate/delegateId'
import type { DelegateEmit } from '../delegate/DelegateJobService'
import type { DelegateRunResult } from '../delegate/runnerCore'
import type { DelegateEscalation } from '../delegate/router/resolveDelegate'
import type { RouteDecision } from '../../../shared/delegate/route'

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
    /** Artifact Refine writes a staged file, so the delegate must be granted writes. */
    writable?: boolean
  }): string
  await(
    conversationId: string,
    jobId: string,
    timeoutSeconds?: number
  ): Promise<DelegateRunResult | null>
  cancel(conversationId: string, jobId: string): boolean
}

/** What the executor resolves before a run; the prompt and preload feed the router. */
export interface DelegateModelRequest {
  prompt: string
  files?: string[]
  wikiDocs?: string[]
  cwd?: string
  signal?: AbortSignal
}

/** A bare id, or a router pick carrying its route (see `resolveDelegateModel`). */
export type DelegateModelResolution =
  string | null | { id: string; route?: RouteDecision; escalation?: DelegateEscalation }

export type DelegateModelResolver = (
  explicit: string | undefined,
  req: DelegateModelRequest
) => DelegateModelResolution | Promise<DelegateModelResolution>

export interface DelegateExecutorDeps {
  jobs: DelegateJobQueue
  /**
   * Resolve the brand-qualified delegate id (`ollama:qwen3:8b`). An omitted
   * model goes through the same path as `kleron_delegate`: router when on,
   * else the default delegate.
   */
  resolveModel: DelegateModelResolver
  resolveCwd: () => string
  mintId?: () => string
  /** No-op emit by default — executor runs do not need chat task chrome. */
  emit?: DelegateEmit
}

interface JobState {
  handle: ExecHandle
  conversationId: string
  jobId: string
  status: ExecStatus
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const out = value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
  return out.length > 0 ? out : undefined
}

function isCancelledResult(result: DelegateRunResult): boolean {
  const err = (result.error ?? '').toLowerCase()
  return err.includes('cancel')
}

/** The delegate-model resolver over `resolveDelegateModel`'s option shape. */
export function createDelegateModelResolver(
  resolve: (opts: {
    explicit?: string
    prompt: string
    files?: string[]
    wikiDocs?: string[]
    cwd?: string
    signal?: AbortSignal
  }) => Promise<DelegateModelResolution>
): DelegateModelResolver {
  return (explicit, req) => resolve({ explicit: explicit?.trim() || undefined, ...req })
}

export class DelegateExecutor implements Executor {
  readonly id = EXECUTOR_IDS.DELEGATE

  private readonly jobs: DelegateJobQueue
  private readonly resolveModel: DelegateModelResolver
  private readonly resolveCwd: () => string
  private readonly mintId: () => string
  private readonly emit: DelegateEmit

  private readonly states = new Map<string, JobState>()

  constructor(deps: DelegateExecutorDeps) {
    this.jobs = deps.jobs
    this.resolveModel = deps.resolveModel
    this.resolveCwd = deps.resolveCwd
    this.mintId = deps.mintId ?? (() => ulid())
    this.emit = deps.emit ?? (() => {})
  }

  async dispatch(execution: ExecutionRequest): Promise<ExecHandle> {
    const handleId = `${this.id}:${execution.runId}:${this.mintId()}`
    const conversationId = `${EXECUTOR_SESSION_PREFIX}delegate-${execution.runId}`
    const handle: ExecHandle = { id: handleId, executorId: this.id }

    const status: ExecStatus = { handleId, status: 'running' }
    const state: JobState = {
      handle,
      conversationId,
      jobId: '',
      status
    }
    this.states.set(handleId, state)

    const finish = (kind: ExecStatusKind, patch?: Partial<ExecStatus>): void => {
      status.status = kind
      if (patch?.output !== undefined) status.output = patch.output
      if (patch?.summary !== undefined) status.summary = patch.summary
      if (patch?.tokensUsed !== undefined) status.tokensUsed = patch.tokensUsed
      if (patch?.costUsd !== undefined) status.costUsd = patch.costUsd
      if (patch?.error !== undefined) status.error = patch.error
    }

    if (execution.signal?.aborted) {
      finish('cancelled', { error: 'Cancelled before start' })
      return handle
    }

    const explicitModel =
      execution.agentId?.trim() ||
      (typeof execution.context?.model === 'string' ? execution.context.model.trim() : '') ||
      undefined

    const prompt = execution.prompt
    // The visible space's project, frozen now: the job may run (or retry) after
    // the user switched spaces, and its wiki reads must stay on this one.
    const projectRoot = this.resolveCwd()
    const cwd =
      (typeof execution.context?.cwd === 'string' && execution.context.cwd.trim()) || projectRoot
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
      // surfaced: finish('failed') reports the error on the execution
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
          '(e.g. "ollama:qwen3:8b"), set agents.delegator.defaultDelegate, ' +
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
        ...(projectRoot ? { projectRoot } : {}),
        writable: true,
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

      finish('done', {
        output,
        summary: output ? output.slice(0, 240) : undefined,
        ...(tokens ? { tokensUsed: tokens } : {}),
        ...(typeof result.costUsd === 'number' ? { costUsd: result.costUsd } : {})
      })
      return handle
    } catch (err) {
      // surfaced: finish('failed') reports the error on the execution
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

    return { ...state.status }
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
    }
  }
}
