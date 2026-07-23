// =============================================================================
// GuardEngine — hybrid deterministic + LLM-judge evaluation (LM-10).
// =============================================================================
// Evaluates a GuardSpec: in-process predicates first, then (when configured) a
// cheap local judge via DelegateExecutor (LM-08). Maps the outcome onto a
// GuardAction with a recorded reason for the live-run / checkpoint UI.
// =============================================================================

import type {
  ExecHandle,
  Executor,
  GuardAction,
  GuardSpec,
  JudgeVerdict,
  LoopRun,
  NodeExecution,
  Predicate,
  RunState
} from '../../../shared/loop'
import { LOOP_EXECUTOR_IDS } from '../../../shared/loop'
import type { ExecutorRegistry } from './executors/ExecutorRegistry'

/** Runtime-supplied facts for deterministic checks + judge context. */
export interface GuardEvalContext {
  lastOutput?: string
  lastSummary?: string
  lastExitCode?: number
  lastFilesChanged?: string[]
  /** Explicit tests-pass flag from the last Task / probe. */
  testsPass?: boolean
  /** Lint error count from the last Task / probe. */
  lintErrorCount?: number
}

export interface GuardEvaluateParams {
  runId: string
  nodeId: string
  iteration: number
  guard: GuardSpec
  run: LoopRun
  ctx: GuardEvalContext
  /** Graph-level default judge model when the guard omits one. */
  judgeModel?: string
  signal?: AbortSignal
}

/**
 * Outcome of evaluating a guard. `action` is what the runtime should do next;
 * `reason` is always set so the UI / IterationRecord can surface it.
 */
export interface GuardEvalResult {
  /** True when a predicate tripped or the judge returned stop/escalate. */
  triggered: boolean
  action: GuardAction
  reason: string
  /** Present when a deterministic predicate caused the trigger. */
  trippedPredicate?: Predicate
  /** Present when the LLM judge ran successfully. */
  judgeVerdict?: JudgeVerdict
  escalateToExecutorId?: string
  tokensUsed?: number
  costUsd?: number
  output?: string
}

export interface GuardEngineDeps {
  executors: ExecutorRegistry
  now?: () => number
  /**
   * Optional override for the judge executor (tests). Defaults to resolving
   * {@link LOOP_EXECUTOR_IDS.DELEGATE} from the registry.
   */
  resolveJudgeExecutor?: () => Executor | null
  /** Max polls while awaiting a still-running/pending judge handle. */
  maxJudgePolls?: number
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
}

const DEFAULT_MAX_JUDGE_POLLS = 64

export class GuardEngine {
  private readonly executors: ExecutorRegistry
  private readonly now: () => number
  private readonly resolveJudgeExecutor: () => Executor | null
  private readonly maxJudgePolls: number
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>

  constructor(deps: GuardEngineDeps) {
    this.executors = deps.executors
    this.now = deps.now ?? Date.now
    this.resolveJudgeExecutor =
      deps.resolveJudgeExecutor ?? (() => this.executors.tryResolve(LOOP_EXECUTOR_IDS.DELEGATE))
    this.maxJudgePolls = deps.maxJudgePolls ?? DEFAULT_MAX_JUDGE_POLLS
    this.sleep = deps.sleep ?? defaultSleep
  }

  /**
   * Evaluate `guard` against the current run cursor + context.
   * Deterministic predicates short-circuit before the judge runs.
   */
  async evaluate(params: GuardEvaluateParams): Promise<GuardEvalResult> {
    const { guard, run, ctx } = params

    const tripped = (guard.deterministic ?? []).find((p) =>
      predicateTripped(p, run.state, ctx, this.now, run.startedAt)
    )

    if (tripped) {
      const action = guard.onTrigger
      const reason =
        guard.message?.trim() ||
        `guard predicate "${tripped.kind}"${tripped.label ? ` (${tripped.label})` : ''} tripped`
      return {
        triggered: true,
        action,
        reason,
        trippedPredicate: tripped,
        ...(action === 'escalate' && guard.escalateToExecutorId
          ? { escalateToExecutorId: guard.escalateToExecutorId }
          : {})
      }
    }

    if (!guard.judge) {
      return {
        triggered: false,
        action: 'continue',
        reason: 'no deterministic predicate tripped'
      }
    }

    return this.runJudge(params)
  }

  private async runJudge(params: GuardEvaluateParams): Promise<GuardEvalResult> {
    const { guard, ctx, runId, nodeId, iteration, judgeModel, signal } = params
    const judge = guard.judge!
    const executor = this.resolveJudgeExecutor()
    if (!executor) {
      return {
        triggered: true,
        action: 'pause',
        reason: 'guard judge unavailable (no delegate executor registered)'
      }
    }

    const allowed = judge.returns?.length
      ? judge.returns
      : (['continue', 'stop', 'escalate'] as JudgeVerdict[])

    const execution: NodeExecution = {
      runId,
      nodeId,
      iteration,
      prompt: judge.rubric,
      agentId: judge.model || judgeModel,
      signal,
      context: {
        role: 'judge',
        judge: true,
        rubric: judge.rubric,
        model: judge.model || judgeModel,
        allowedVerdicts: allowed,
        ...(ctx.lastOutput ? { priorOutput: ctx.lastOutput } : {}),
        ...(ctx.lastSummary ? { summary: ctx.lastSummary } : {})
      }
    }

    let handle: ExecHandle
    try {
      handle = await executor.dispatch(execution)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return {
        triggered: true,
        action: 'pause',
        reason: `guard judge dispatch failed: ${message}`
      }
    }

    const status = await this.awaitHandle(executor, handle, signal)
    if (status.status === 'cancelled' || signal?.aborted) {
      return {
        triggered: true,
        action: 'pause',
        reason: status.error ?? 'guard judge cancelled',
        ...(status.tokensUsed !== undefined ? { tokensUsed: status.tokensUsed } : {}),
        ...(status.costUsd !== undefined ? { costUsd: status.costUsd } : {}),
        ...(status.output !== undefined ? { output: status.output } : {})
      }
    }

    if (status.status === 'failed') {
      return {
        triggered: true,
        action: 'pause',
        reason: status.error ?? 'guard judge failed',
        ...(status.tokensUsed !== undefined ? { tokensUsed: status.tokensUsed } : {}),
        ...(status.costUsd !== undefined ? { costUsd: status.costUsd } : {}),
        ...(status.output !== undefined ? { output: status.output } : {})
      }
    }

    // Prefer structured fields when the executor (DelegateExecutor) stamped them
    // onto the iteration; fall back to parsing summary / output.
    const fromExecutor = readJudgeFromExecutor(executor, handle.id)
    const parsed =
      fromExecutor ?? parseJudgeFromText(status.summary ?? status.output ?? '', allowed)

    if (!parsed) {
      return {
        triggered: true,
        action: 'pause',
        reason: 'guard judge returned no usable verdict',
        ...(status.tokensUsed !== undefined ? { tokensUsed: status.tokensUsed } : {}),
        ...(status.costUsd !== undefined ? { costUsd: status.costUsd } : {}),
        ...(status.output !== undefined ? { output: status.output } : {})
      }
    }

    return mapJudgeVerdict(parsed.verdict, parsed.reason, guard, {
      tokensUsed: status.tokensUsed,
      costUsd: status.costUsd,
      output: status.output
    })
  }

  private async awaitHandle(
    executor: Executor,
    handle: ExecHandle,
    signal?: AbortSignal
  ): Promise<Awaited<ReturnType<Executor['poll']>>> {
    for (let i = 0; i < this.maxJudgePolls; i++) {
      if (signal?.aborted) {
        try {
          await executor.cancel(handle)
        } catch {
          // best-effort
        }
        return { handleId: handle.id, status: 'cancelled', error: 'aborted' }
      }
      const status = await executor.poll(handle)
      if (status.status === 'done' || status.status === 'failed' || status.status === 'cancelled') {
        return status
      }
      await this.sleep(5, signal)
    }
    try {
      await executor.cancel(handle)
    } catch {
      // best-effort
    }
    return {
      handleId: handle.id,
      status: 'failed',
      error: 'guard judge timed out waiting for a terminal status'
    }
  }
}

/**
 * Map a judge verdict onto a GuardAction.
 * - `continue` → keep walking (not triggered)
 * - `stop` → funnel onto `onTrigger` (AC: typically pause with a recorded reason)
 * - `escalate` → escalate action (+ escalateToExecutorId when set)
 */
export function mapJudgeVerdict(
  verdict: JudgeVerdict,
  judgeReason: string,
  guard: GuardSpec,
  extras: { tokensUsed?: number; costUsd?: number; output?: string } = {}
): GuardEvalResult {
  const reason = guard.message?.trim() ? `${guard.message.trim()} — ${judgeReason}` : judgeReason

  if (verdict === 'continue') {
    return {
      triggered: false,
      action: 'continue',
      reason,
      judgeVerdict: verdict,
      ...extras
    }
  }

  if (verdict === 'escalate') {
    return {
      triggered: true,
      action: 'escalate',
      reason,
      judgeVerdict: verdict,
      ...(guard.escalateToExecutorId ? { escalateToExecutorId: guard.escalateToExecutorId } : {}),
      ...extras
    }
  }

  // stop → onTrigger (pause / alarm / notify / escalate / continue).
  // When onTrigger is `continue`, still pause so a stop verdict cannot be ignored.
  const action: GuardAction = guard.onTrigger === 'continue' ? 'pause' : guard.onTrigger
  return {
    triggered: true,
    action,
    reason,
    judgeVerdict: verdict,
    ...(action === 'escalate' && guard.escalateToExecutorId
      ? { escalateToExecutorId: guard.escalateToExecutorId }
      : {}),
    ...extras
  }
}

/**
 * Deterministic predicate check used by GuardEngine and LoopBack `until`.
 */
export function predicateTripped(
  pred: Predicate,
  state: RunState,
  ctx: GuardEvalContext,
  now: () => number,
  startedAt?: string
): boolean {
  switch (pred.kind) {
    case 'iterations':
      return state.iteration >= pred.max
    case 'tokenBudget':
      return state.budgetSpent.tokens >= pred.max
    case 'costUsd':
      return state.budgetSpent.costUsd >= pred.max
    case 'wallClock': {
      if (!startedAt) return false
      const started = Date.parse(startedAt)
      if (Number.isNaN(started)) return false
      return now() - started >= pred.maxMs
    }
    case 'exitCode':
      return ctx.lastExitCode === pred.equals
    case 'testsPass':
      // Trip when tests are known to have failed.
      return ctx.testsPass === false
    case 'lintErrors': {
      if (ctx.lintErrorCount === undefined) return false
      return ctx.lintErrorCount > pred.max
    }
    case 'regex': {
      const source = ctx.lastOutput ?? ''
      try {
        return new RegExp(pred.pattern, pred.flags).test(source)
      } catch {
        return false
      }
    }
    case 'filesChanged': {
      const files = ctx.lastFilesChanged ?? []
      const count = pred.paths?.length
        ? files.filter((f) => pred.paths!.some((p) => f.startsWith(p) || f.includes(p))).length
        : files.length
      if (pred.min !== undefined && count < pred.min) return true
      if (pred.max !== undefined && count > pred.max) return true
      return false
    }
    default: {
      const _exhaustive: never = pred
      void _exhaustive
      return false
    }
  }
}

export function createGuardEngine(deps: GuardEngineDeps): GuardEngine {
  return new GuardEngine(deps)
}

// ── Internals ────────────────────────────────────────────────────────────────

interface JudgeFields {
  getIterationRecord?(handleId: string): { verdict?: JudgeVerdict; reason?: string } | null
}

function readJudgeFromExecutor(
  executor: Executor,
  handleId: string
): { verdict: JudgeVerdict; reason: string } | null {
  const withIter = executor as Executor & JudgeFields
  const record = withIter.getIterationRecord?.(handleId)
  if (!record?.verdict) return null
  if (record.verdict !== 'continue' && record.verdict !== 'stop' && record.verdict !== 'escalate') {
    return null
  }
  return {
    verdict: record.verdict,
    reason: record.reason?.trim() || `Judge returned ${record.verdict}`
  }
}

function parseJudgeFromText(
  text: string,
  allowed: readonly JudgeVerdict[]
): { verdict: JudgeVerdict; reason: string } | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  const allowedSet = new Set(allowed)

  const tryObject = (raw: string): { verdict: JudgeVerdict; reason: string } | null => {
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

  // "stop: tests still fail" summary form from DelegateExecutor
  const summaryMatch = trimmed.match(/^(continue|stop|escalate)\s*:\s*(.+)$/i)
  if (summaryMatch) {
    const verdict = summaryMatch[1].toLowerCase() as JudgeVerdict
    if (allowedSet.has(verdict)) {
      return { verdict, reason: summaryMatch[2].trim() }
    }
  }

  for (const verdict of ['continue', 'stop', 'escalate'] as const) {
    if (!allowedSet.has(verdict)) continue
    if (new RegExp(`\\b${verdict}\\b`, 'i').test(trimmed)) {
      return { verdict, reason: trimmed.slice(0, 240) }
    }
  }
  return null
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('aborted'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new Error('aborted'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
