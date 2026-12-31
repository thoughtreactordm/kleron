// One row per delegate job at a terminal state, plus the session and daily spend sums behind the
// router's budget clamp. Electron-free: the store is typed against the better-sqlite3 slice that
// node:sqlite also satisfies, so vitest runs the real SQL. routeLogDb.ts opens the global DB.

import type { CatalogModelPricing } from '../../../shared/httpAgentic'
import type { DelegateResultsRow } from '../../../shared/delegate/results'
import type { RouteHop, RouteDecision, Tier } from '../../../shared/delegate/route'
import type {
  DelegateJobRecord,
  DelegateJobRun,
  DelegateVerdict,
  OwedCheck
} from './DelegateJobService'

export type RouteOutcome = 'success' | 'failed' | 'timeout' | 'cancelled'
export type RouteLogSource = 'explicit' | 'default' | RouteDecision['source']

export interface RouteLogRow {
  id: string
  createdAt: number
  projectId: string | null
  convId: string
  jobId: string
  source: RouteLogSource
  decisionTransport: string | null
  decisionMs: number | null
  decisionCostUsd: number | null
  taskClass: string | null
  complexity: number | null
  flags: string[]
  confidence: number | null
  baseTier: Tier | null
  finalTier: Tier | null
  model: string
  hops: RouteHop[]
  outcome: RouteOutcome
  /** Run spend only; `decisionCostUsd` is separate. Unknown spend counts as 0. */
  costUsd: number
  costUnknown: boolean
  durationMs: number
  promptHead: string
  /** Steering-engine job kind; null on unsteered jobs. */
  jobKind: string | null
  /** First-pass verdict; null when the job was not steered. */
  firstPass: boolean | null
  /** True when real post-write gates ran and reported a verdict; null otherwise. */
  checked: boolean | null
  /** Whether those gates all passed, whatever else first pass asks for. */
  checksPassed: boolean | null
  /** Tool/model calls the job made; null when its runner doesn't count them. */
  calls: number | null
  /** Tokens of the run that answered; null when its runner doesn't report them. */
  inputTokens: number | null
  outputTokens: number | null
  /** Whether the output cap or context limit cut the answer off; null when the runner doesn't say. */
  lengthCapped: boolean | null
}

/**
 * One run's cost, in order: the runner's own `costUsd`, else catalog pricing ×
 * tokens, else $0 for Ollama, else unknown (counted as $0, flagged).
 */
export function resolveRunCost(
  run: DelegateJobRun,
  pricing: CatalogModelPricing | undefined
): { costUsd: number; unknown: boolean } {
  const { result } = run
  if (result.costUsd !== undefined) return { costUsd: result.costUsd, unknown: false }
  if (pricing && (result.inputTokens !== undefined || result.outputTokens !== undefined)) {
    const usd =
      ((result.inputTokens ?? 0) * pricing.promptPerM +
        (result.outputTokens ?? 0) * pricing.completionPerM) /
      1_000_000
    return { costUsd: usd, unknown: false }
  }
  if (run.model.startsWith('ollama:')) return { costUsd: 0, unknown: false }
  return { costUsd: 0, unknown: true }
}

// The runners' only timeout message (runners.ts); nothing else says "timed out".
const TIMEOUT_ERROR = /^Delegate timed out\b/

function outcomeOf(record: DelegateJobRecord): RouteOutcome {
  if (record.result.success) return 'success'
  if (record.cancelled) return 'cancelled'
  return TIMEOUT_ERROR.test(record.result.error ?? '') ? 'timeout' : 'failed'
}

/** The model asked for beside the ones that ran, for the diagnostics log. No prompt or error text. */
export function finishedJobData(record: DelegateJobRecord): Record<string, unknown> {
  return {
    jobId: record.jobId,
    conversationId: record.conversationId,
    source: record.params.route?.source ?? record.params.source ?? 'explicit',
    requested: record.params.model,
    ran: record.runs.map((run) => run.model),
    outcome: outcomeOf(record),
    ms: record.result.durationMs
  }
}

export interface RouteRowEnv {
  id: string
  projectId: string | null
  /** Catalog pricing for a brand-qualified id, if known. */
  pricing: (model: string) => CatalogModelPricing | undefined
}

/** Only runs on Kleron's own loop count calls; one run that didn't makes the total unknown. */
function countedCalls(runs: readonly DelegateJobRun[]): number | null {
  const counts = runs.map((run) => run.result.perf?.calls)
  return counts.length > 0 && counts.every((n) => n !== undefined)
    ? counts.reduce((sum: number, n) => sum + (n ?? 0), 0)
    : null
}

export function buildRouteRow(record: DelegateJobRecord, env: RouteRowEnv): RouteLogRow {
  const decision = record.params.route
  const doneReason = record.result.perf?.doneReason
  const profile = decision?.profile
  let costUsd = 0
  let costUnknown = false
  for (const run of record.runs) {
    const cost = resolveRunCost(run, env.pricing(run.model))
    costUsd += cost.costUsd
    costUnknown ||= cost.unknown
  }
  return {
    id: env.id,
    createdAt: record.finishedAt,
    projectId: env.projectId,
    convId: record.conversationId,
    jobId: record.jobId,
    // A router pick always carries its decision, so only explicit/default remain.
    source: decision?.source ?? (record.params.source === 'default' ? 'default' : 'explicit'),
    decisionTransport: decision?.decision?.transport ?? null,
    decisionMs: decision?.decision?.durationMs ?? null,
    decisionCostUsd: decision?.decision?.costUsd ?? null,
    taskClass: profile?.taskClass ?? null,
    complexity: profile?.complexity ?? null,
    flags: profile
      ? [
          profile.needsWrite && 'write',
          profile.needsVision && 'vision',
          profile.needsLongCtx && 'long-context'
        ].filter((f): f is string => typeof f === 'string')
      : [],
    confidence: profile?.confidence ?? null,
    baseTier: decision?.baseTier ?? null,
    finalTier: record.route?.tier ?? null,
    model: record.model,
    hops: record.route?.hops ?? [],
    outcome: outcomeOf(record),
    costUsd,
    costUnknown,
    durationMs: record.result.durationMs,
    promptHead: record.promptHead,
    jobKind: record.params.steering?.jobKind ?? null,
    firstPass: record.firstPass ?? record.result.firstPass ?? null,
    checked: null,
    checksPassed: null,
    calls: countedCalls(record.runs),
    inputTokens: record.result.inputTokens ?? null,
    outputTokens: record.result.outputTokens ?? null,
    lengthCapped: doneReason === undefined ? null : doneReason === 'length'
  }
}

/** The slice of better-sqlite3 (and `node:sqlite`) the store uses. */
export interface RouteLogDb {
  prepare(sql: string): {
    run(...params: unknown[]): unknown
    get(...params: unknown[]): unknown
    all(...params: unknown[]): unknown[]
  }
}

interface RouteLogDbRow {
  id: string
  created_at: number
  project_id: string | null
  conv_id: string
  job_id: string
  source: string
  decision_transport: string | null
  decision_ms: number | null
  decision_cost_usd: number | null
  task_class: string | null
  complexity: number | null
  flags: string | null
  confidence: number | null
  base_tier: string | null
  final_tier: string | null
  model: string
  hops: string | null
  outcome: string
  cost_usd: number
  cost_unknown: number
  duration_ms: number
  prompt_head: string
  job_kind: string | null
  first_pass: number | null
  checked: number | null
  checks_passed: number | null
  calls: number | null
  input_tokens: number | null
  output_tokens: number | null
  length_capped: number | null
}

function parseList<T>(raw: string | null): T[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    // A stored list column that is not valid JSON is read as an empty list, row by row.
    return []
  }
}

function fromDb(r: RouteLogDbRow): RouteLogRow {
  return {
    id: r.id,
    createdAt: r.created_at,
    projectId: r.project_id,
    convId: r.conv_id,
    jobId: r.job_id,
    source: r.source as RouteLogSource,
    decisionTransport: r.decision_transport,
    decisionMs: r.decision_ms,
    decisionCostUsd: r.decision_cost_usd,
    taskClass: r.task_class,
    complexity: r.complexity,
    flags: parseList<string>(r.flags),
    confidence: r.confidence,
    baseTier: r.base_tier as Tier | null,
    finalTier: r.final_tier as Tier | null,
    model: r.model,
    hops: parseList<RouteHop>(r.hops),
    outcome: r.outcome as RouteOutcome,
    costUsd: r.cost_usd,
    costUnknown: r.cost_unknown === 1,
    durationMs: r.duration_ms,
    promptHead: r.prompt_head,
    jobKind: r.job_kind ?? null,
    firstPass: r.first_pass === null || r.first_pass === undefined ? null : r.first_pass === 1,
    checked: r.checked === null || r.checked === undefined ? null : r.checked === 1,
    checksPassed:
      r.checks_passed === null || r.checks_passed === undefined ? null : r.checks_passed === 1,
    calls: r.calls ?? null,
    inputTokens: r.input_tokens ?? null,
    outputTokens: r.output_tokens ?? null,
    lengthCapped:
      r.length_capped === null || r.length_capped === undefined ? null : r.length_capped === 1
  }
}

export class RouteLogStore {
  constructor(private readonly db: RouteLogDb) {}

  insert(row: RouteLogRow): void {
    this.db
      .prepare(
        `INSERT INTO delegate_routes (
          id, created_at, project_id, conv_id, job_id, source,
          decision_transport, decision_ms, decision_cost_usd,
          task_class, complexity, flags, confidence, base_tier, final_tier, model, hops,
          outcome, cost_usd, cost_unknown, duration_ms, prompt_head, job_kind, first_pass,
          checked, checks_passed, calls, input_tokens, output_tokens, length_capped
        ) VALUES (
          @id, @created_at, @project_id, @conv_id, @job_id, @source,
          @decision_transport, @decision_ms, @decision_cost_usd,
          @task_class, @complexity, @flags, @confidence, @base_tier, @final_tier, @model, @hops,
          @outcome, @cost_usd, @cost_unknown, @duration_ms, @prompt_head, @job_kind, @first_pass,
          @checked, @checks_passed, @calls, @input_tokens, @output_tokens, @length_capped
        )`
      )
      .run({
        id: row.id,
        created_at: row.createdAt,
        project_id: row.projectId,
        conv_id: row.convId,
        job_id: row.jobId,
        source: row.source,
        decision_transport: row.decisionTransport,
        decision_ms: row.decisionMs,
        decision_cost_usd: row.decisionCostUsd,
        task_class: row.taskClass,
        complexity: row.complexity,
        flags: JSON.stringify(row.flags),
        confidence: row.confidence,
        base_tier: row.baseTier,
        final_tier: row.finalTier,
        model: row.model,
        hops: JSON.stringify(row.hops),
        outcome: row.outcome,
        cost_usd: row.costUsd,
        cost_unknown: row.costUnknown ? 1 : 0,
        duration_ms: row.durationMs,
        prompt_head: row.promptHead,
        job_kind: row.jobKind,
        first_pass: row.firstPass === null ? null : row.firstPass ? 1 : 0,
        checked: row.checked === null ? null : row.checked ? 1 : 0,
        checks_passed: row.checksPassed === null ? null : row.checksPassed ? 1 : 0,
        calls: row.calls,
        input_tokens: row.inputTokens,
        output_tokens: row.outputTokens,
        length_capped: row.lengthCapped === null ? null : row.lengthCapped ? 1 : 0
      })
  }

  /** Post-write checks finish after the row is written; add their verdict. */
  setVerdict(jobId: string, verdict: DelegateVerdict): void {
    this.db
      .prepare(
        'UPDATE delegate_routes SET first_pass = ?, checked = 1, checks_passed = ? WHERE job_id = ?'
      )
      .run(verdict.firstPass ? 1 : 0, verdict.checksPassed ? 1 : 0, jobId)
  }

  /** Keep checks a finished job is owed, so they survive a restart. */
  saveOwedCheck(owed: OwedCheck): void {
    this.db
      .prepare('INSERT OR IGNORE INTO delegate_owed_checks (job_id, data) VALUES (?, ?)')
      .run(owed.jobId, JSON.stringify(owed))
  }

  removeOwedCheck(jobId: string): void {
    this.db.prepare('DELETE FROM delegate_owed_checks WHERE job_id = ?').run(jobId)
  }

  owedChecks(): OwedCheck[] {
    const rows = this.db.prepare('SELECT data FROM delegate_owed_checks').all() as {
      data: string
    }[]
    return rows.map((r) => JSON.parse(r.data) as OwedCheck)
  }

  /** Newest first. */
  list(limit = 100): RouteLogRow[] {
    return (
      this.db
        .prepare('SELECT * FROM delegate_routes ORDER BY created_at DESC LIMIT ?')
        .all(limit) as RouteLogDbRow[]
    ).map(fromDb)
  }

  /** Per-model-and-kind aggregates since `since` (epoch ms), for the results table and the agent. */
  resultsSummary(
    since: number,
    only: { model?: string; jobKind?: string } = {}
  ): DelegateResultsRow[] {
    const rows = this.db
      .prepare(
        `SELECT model, job_kind, outcome, COALESCE(checks_passed, first_pass) AS checks_passed,
                checked, first_pass, duration_ms, calls, input_tokens, output_tokens, length_capped
         FROM delegate_routes
         WHERE created_at >= @since
           AND (@model IS NULL OR model = @model)
           AND (@job_kind IS NULL OR job_kind = @job_kind)`
      )
      .all({
        since,
        model: only.model ?? null,
        job_kind: only.jobKind ?? null
      }) as Array<{
      model: string
      job_kind: string | null
      outcome: string
      checks_passed: number | null
      checked: number | null
      first_pass: number | null
      duration_ms: number
      calls: number | null
      input_tokens: number | null
      output_tokens: number | null
      length_capped: number | null
    }>
    const groups = new Map<
      string,
      DelegateResultsRow & Record<'durations' | 'callsList' | 'inputs' | 'outputs', number[]>
    >()
    for (const r of rows) {
      const key = `${r.model}\u0000${r.job_kind ?? ''}`
      let g = groups.get(key)
      if (!g) {
        g = {
          model: r.model,
          jobKind: r.job_kind,
          jobs: 0,
          finishedCleanly: 0,
          checksPassed: 0,
          checksRun: 0,
          firstPasses: 0,
          lengthCapped: 0,
          medianDurationMs: null,
          medianCalls: null,
          medianInputTokens: null,
          medianOutputTokens: null,
          durations: [],
          callsList: [],
          inputs: [],
          outputs: []
        }
        groups.set(key, g)
      }
      g.jobs++
      if (r.outcome === 'success') g.finishedCleanly++
      if (r.checked === 1) {
        g.checksRun++
        if (r.checks_passed === 1) g.checksPassed++
        if (r.first_pass === 1) g.firstPasses++
      }
      if (r.length_capped === 1) g.lengthCapped++
      g.durations.push(r.duration_ms)
      if (r.calls !== null) g.callsList.push(r.calls)
      if (r.input_tokens !== null) g.inputs.push(r.input_tokens)
      if (r.output_tokens !== null) g.outputs.push(r.output_tokens)
    }
    const median = (values: number[]): number | null => {
      if (values.length === 0) return null
      const sorted = [...values].sort((a, b) => a - b)
      const mid = Math.floor(sorted.length / 2)
      return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
    }
    return [...groups.values()]
      .sort(
        (a, b) => a.model.localeCompare(b.model) || (a.jobKind ?? '').localeCompare(b.jobKind ?? '')
      )
      .map(({ durations, callsList, inputs, outputs, ...row }) => ({
        ...row,
        medianDurationMs: median(durations),
        medianCalls: median(callsList),
        medianInputTokens: median(inputs),
        medianOutputTokens: median(outputs)
      }))
  }

  /** Run + decision spend in USD, optionally since a time and/or for one conversation. */
  spend(filter: { since?: number; convId?: string }): number {
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(cost_usd + COALESCE(decision_cost_usd, 0)), 0) AS usd
         FROM delegate_routes
         WHERE (@since IS NULL OR created_at >= @since)
           AND (@conv_id IS NULL OR conv_id = @conv_id)`
      )
      .get({ since: filter.since ?? null, conv_id: filter.convId ?? null }) as { usd: number }
    return row.usd
  }

  /** Delete rows older than `before`; returns how many went. */
  prune(before: number): number {
    const info = this.db
      .prepare('DELETE FROM delegate_routes WHERE created_at < ?')
      .run(before) as { changes: number | bigint }
    return Number(info.changes)
  }
}

export interface BudgetSettings {
  /** Per conversation; 0 = off. */
  sessionBudgetUsd: number
  /** Across projects, since local midnight; 0 = off. */
  dailyBudgetUsd: number
}

export interface BudgetState {
  /** Why auto-routing is clamped; absent = within budget. */
  overBudget?: string
}

/** Local midnight at or before `now`. */
export function localMidnight(now: number): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

const usd = (n: number): string => `$${n.toFixed(2)}`

/**
 * Whether a budget is exhausted. Post-hoc: a budget counts as
 * exhausted once spend reaches it, so the job that crosses it still runs.
 */
export function getBudgetState(
  store: Pick<RouteLogStore, 'spend'>,
  convId: string | undefined,
  settings: BudgetSettings,
  now: number
): BudgetState {
  const session = settings.sessionBudgetUsd > 0 && convId ? settings.sessionBudgetUsd : 0
  const daily = settings.dailyBudgetUsd > 0 ? settings.dailyBudgetUsd : 0
  const sessionSpentUsd = session ? store.spend({ convId }) : 0
  const dailySpentUsd = daily ? store.spend({ since: localMidnight(now) }) : 0
  const over = [
    session && sessionSpentUsd >= session
      ? `session budget ${usd(session)} reached (${usd(sessionSpentUsd)} spent)`
      : null,
    daily && dailySpentUsd >= daily
      ? `daily budget ${usd(daily)} reached (${usd(dailySpentUsd)} spent today)`
      : null
  ].filter((r): r is string => r !== null)
  return { ...(over.length && { overBudget: over.join('; ') }) }
}
