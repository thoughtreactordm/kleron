// =============================================================================
// LoopRunStore — persistence for Ouro run + iteration rows (LM-04).
// =============================================================================
// Storage-agnostic interface so LoopRunService stays unit-testable without the
// Electron-ABI better-sqlite3 native module (same split as taskWorktreeBindings).
// Production wires SqliteLoopRunStore against the per-project chat.db.
// =============================================================================

import type Database from 'better-sqlite3'
import type {
  BudgetSpent,
  IterationRecord,
  IterationRecordStatus,
  LoopNodeKind,
  LoopRun,
  RunState,
  RunStatus
} from '../../../shared/loop'

/** Minimal persistence contract the run lifecycle needs. */
export interface LoopRunStore {
  insertRun(run: LoopRun): void
  updateRun(run: LoopRun): void
  getRun(runId: string): LoopRun | null
  listRuns(graphId?: string): LoopRun[]
  deleteRun(runId: string): boolean
  upsertIteration(record: IterationRecord): void
  listIterations(runId: string): IterationRecord[]
}

// --- In-memory store (unit tests) -------------------------------------------

/** Faithful in-memory mirror of the SQLite tables for vitest. */
export class MemoryLoopRunStore implements LoopRunStore {
  private readonly runs = new Map<string, LoopRun>()
  private readonly iterations = new Map<string, IterationRecord>()

  insertRun(run: LoopRun): void {
    if (this.runs.has(run.id)) throw new Error(`Loop run "${run.id}" already exists.`)
    this.runs.set(run.id, cloneRun(run))
  }

  updateRun(run: LoopRun): void {
    if (!this.runs.has(run.id)) throw new Error(`No loop run found with id "${run.id}".`)
    this.runs.set(run.id, cloneRun(run))
  }

  getRun(runId: string): LoopRun | null {
    const run = this.runs.get(runId)
    return run ? cloneRun(run) : null
  }

  listRuns(graphId?: string): LoopRun[] {
    const all = [...this.runs.values()].map(cloneRun)
    const filtered = graphId ? all.filter((r) => r.graphId === graphId) : all
    return filtered.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  deleteRun(runId: string): boolean {
    const existed = this.runs.delete(runId)
    if (existed) {
      for (const [id, rec] of this.iterations) {
        if (rec.runId === runId) this.iterations.delete(id)
      }
    }
    return existed
  }

  upsertIteration(record: IterationRecord): void {
    if (!this.runs.has(record.runId)) {
      throw new Error(`No loop run found with id "${record.runId}".`)
    }
    this.iterations.set(record.id, cloneIteration(record))
  }

  listIterations(runId: string): IterationRecord[] {
    return [...this.iterations.values()]
      .filter((r) => r.runId === runId)
      .map(cloneIteration)
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
  }
}

function cloneRun(run: LoopRun): LoopRun {
  return {
    ...run,
    state: {
      ...run.state,
      budgetSpent: { ...run.state.budgetSpent }
    }
  }
}

function cloneIteration(record: IterationRecord): IterationRecord {
  return {
    ...record,
    ...(record.filesChanged ? { filesChanged: [...record.filesChanged] } : {})
  }
}

// --- SQLite store (production — chat.db) ------------------------------------

interface LoopRunRow {
  id: string
  graph_id: string
  status: string
  iteration: number
  budget_tokens: number
  budget_cost_usd: number
  budget_wall_clock_ms: number
  active_node_id: string | null
  pause_reason: string | null
  error: string | null
  pending_exec_handle_id: string | null
  created_at: string
  updated_at: string
  started_at: string | null
  ended_at: string | null
}

interface LoopIterationRow {
  id: string
  run_id: string
  iteration: number
  node_id: string
  node_kind: string
  started_at: string
  ended_at: string | null
  status: string
  executor_id: string | null
  output: string | null
  summary: string | null
  tokens_used: number | null
  cost_usd: number | null
  exit_code: number | null
  files_changed: string | null
  verdict: string | null
  reason: string | null
  error: string | null
}

/** `LoopRunStore` backed by `loop_runs` / `loop_iterations` in a project chat.db. */
export class SqliteLoopRunStore implements LoopRunStore {
  constructor(private readonly db: Database.Database) {}

  insertRun(run: LoopRun): void {
    this.db
      .prepare(
        `INSERT INTO loop_runs (
           id, graph_id, status, iteration,
           budget_tokens, budget_cost_usd, budget_wall_clock_ms,
           active_node_id, pause_reason, error, pending_exec_handle_id,
           created_at, updated_at, started_at, ended_at
         ) VALUES (
           @id, @graphId, @status, @iteration,
           @budgetTokens, @budgetCostUsd, @budgetWallClockMs,
           @activeNodeId, @pauseReason, @error, @pendingExecHandleId,
           @createdAt, @updatedAt, @startedAt, @endedAt
         )`
      )
      .run(runToParams(run))
  }

  updateRun(run: LoopRun): void {
    const result = this.db
      .prepare(
        `UPDATE loop_runs SET
           graph_id = @graphId,
           status = @status,
           iteration = @iteration,
           budget_tokens = @budgetTokens,
           budget_cost_usd = @budgetCostUsd,
           budget_wall_clock_ms = @budgetWallClockMs,
           active_node_id = @activeNodeId,
           pause_reason = @pauseReason,
           error = @error,
           pending_exec_handle_id = @pendingExecHandleId,
           updated_at = @updatedAt,
           started_at = @startedAt,
           ended_at = @endedAt
         WHERE id = @id`
      )
      .run(runToParams(run))
    if (result.changes === 0) throw new Error(`No loop run found with id "${run.id}".`)
  }

  getRun(runId: string): LoopRun | null {
    const row = this.db.prepare('SELECT * FROM loop_runs WHERE id = ?').get(runId) as
      | LoopRunRow
      | undefined
    return row ? rowToRun(row) : null
  }

  listRuns(graphId?: string): LoopRun[] {
    const rows = (
      graphId
        ? this.db
            .prepare('SELECT * FROM loop_runs WHERE graph_id = ? ORDER BY updated_at DESC')
            .all(graphId)
        : this.db.prepare('SELECT * FROM loop_runs ORDER BY updated_at DESC').all()
    ) as LoopRunRow[]
    return rows.map(rowToRun)
  }

  deleteRun(runId: string): boolean {
    const result = this.db.prepare('DELETE FROM loop_runs WHERE id = ?').run(runId)
    return result.changes > 0
  }

  upsertIteration(record: IterationRecord): void {
    this.db
      .prepare(
        `INSERT INTO loop_iterations (
           id, run_id, iteration, node_id, node_kind, started_at, ended_at, status,
           executor_id, output, summary, tokens_used, cost_usd, exit_code,
           files_changed, verdict, reason, error
         ) VALUES (
           @id, @runId, @iteration, @nodeId, @nodeKind, @startedAt, @endedAt, @status,
           @executorId, @output, @summary, @tokensUsed, @costUsd, @exitCode,
           @filesChanged, @verdict, @reason, @error
         )
         ON CONFLICT(id) DO UPDATE SET
           iteration     = excluded.iteration,
           node_id       = excluded.node_id,
           node_kind     = excluded.node_kind,
           started_at    = excluded.started_at,
           ended_at      = excluded.ended_at,
           status        = excluded.status,
           executor_id   = excluded.executor_id,
           output        = excluded.output,
           summary       = excluded.summary,
           tokens_used   = excluded.tokens_used,
           cost_usd      = excluded.cost_usd,
           exit_code     = excluded.exit_code,
           files_changed = excluded.files_changed,
           verdict       = excluded.verdict,
           reason        = excluded.reason,
           error         = excluded.error`
      )
      .run(iterationToParams(record))
  }

  listIterations(runId: string): IterationRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM loop_iterations WHERE run_id = ? ORDER BY started_at ASC')
      .all(runId) as LoopIterationRow[]
    return rows.map(rowToIteration)
  }
}

function emptyBudget(): BudgetSpent {
  return { tokens: 0, costUsd: 0, wallClockMs: 0 }
}

function rowToRun(row: LoopRunRow): LoopRun {
  const state: RunState = {
    status: row.status as RunStatus,
    iteration: row.iteration,
    budgetSpent: {
      tokens: row.budget_tokens,
      costUsd: row.budget_cost_usd,
      wallClockMs: row.budget_wall_clock_ms
    },
    activeNodeId: row.active_node_id
  }
  if (row.pause_reason) state.pauseReason = row.pause_reason
  if (row.error) state.error = row.error
  if (row.pending_exec_handle_id) state.pendingExecHandleId = row.pending_exec_handle_id

  const run: LoopRun = {
    id: row.id,
    graphId: row.graph_id,
    state,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
  if (row.started_at) run.startedAt = row.started_at
  if (row.ended_at) run.endedAt = row.ended_at
  return run
}

function runToParams(run: LoopRun): Record<string, unknown> {
  const budget = run.state.budgetSpent ?? emptyBudget()
  return {
    id: run.id,
    graphId: run.graphId,
    status: run.state.status,
    iteration: run.state.iteration,
    budgetTokens: budget.tokens,
    budgetCostUsd: budget.costUsd,
    budgetWallClockMs: budget.wallClockMs,
    activeNodeId: run.state.activeNodeId,
    pauseReason: run.state.pauseReason ?? null,
    error: run.state.error ?? null,
    pendingExecHandleId: run.state.pendingExecHandleId ?? null,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    startedAt: run.startedAt ?? null,
    endedAt: run.endedAt ?? null
  }
}

function rowToIteration(row: LoopIterationRow): IterationRecord {
  const record: IterationRecord = {
    id: row.id,
    runId: row.run_id,
    iteration: row.iteration,
    nodeId: row.node_id,
    nodeKind: row.node_kind as LoopNodeKind,
    startedAt: row.started_at,
    status: row.status as IterationRecordStatus
  }
  if (row.ended_at) record.endedAt = row.ended_at
  if (row.executor_id) record.executorId = row.executor_id
  if (row.output != null) record.output = row.output
  if (row.summary != null) record.summary = row.summary
  if (row.tokens_used != null) record.tokensUsed = row.tokens_used
  if (row.cost_usd != null) record.costUsd = row.cost_usd
  if (row.exit_code != null) record.exitCode = row.exit_code
  if (row.files_changed) {
    try {
      const parsed = JSON.parse(row.files_changed) as unknown
      if (Array.isArray(parsed)) {
        record.filesChanged = parsed.filter((f): f is string => typeof f === 'string')
      }
    } catch {
      // Corrupt JSON — leave filesChanged unset rather than throw on read.
    }
  }
  if (row.verdict) {
    record.verdict = row.verdict as IterationRecord['verdict']
  }
  if (row.reason) record.reason = row.reason
  if (row.error) record.error = row.error
  return record
}

function iterationToParams(record: IterationRecord): Record<string, unknown> {
  return {
    id: record.id,
    runId: record.runId,
    iteration: record.iteration,
    nodeId: record.nodeId,
    nodeKind: record.nodeKind,
    startedAt: record.startedAt,
    endedAt: record.endedAt ?? null,
    status: record.status,
    executorId: record.executorId ?? null,
    output: record.output ?? null,
    summary: record.summary ?? null,
    tokensUsed: record.tokensUsed ?? null,
    costUsd: record.costUsd ?? null,
    exitCode: record.exitCode ?? null,
    filesChanged: record.filesChanged ? JSON.stringify(record.filesChanged) : null,
    verdict: record.verdict ?? null,
    reason: record.reason ?? null,
    error: record.error ?? null
  }
}
