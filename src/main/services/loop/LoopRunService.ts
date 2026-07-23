// =============================================================================
// LoopRunService — durable Ouro run lifecycle (LM-04).
// =============================================================================
// Persists RunState + IterationRecord[] so a loop survives an app restart
// (the in-memory delegate queue cannot). Graph defs stay on disk (LM-03);
// this service owns only the SQLite cursor in the per-project chat.db.
//
// Lifecycle: create → start → pause / resume → stop | kill
// Runtime (LM-09) also calls saveState / upsertIteration between ticks.
//
// Electron-free when constructed with an injected store factory — vitest uses
// MemoryLoopRunStore; production wires SqliteLoopRunStore via getChatDatabase.
// =============================================================================

import { ulid } from 'ulid'
import { getCurrentProjectPath } from '../projectState'
import type {
  IterationRecord,
  LoopRun,
  LoopRunCreate,
  LoopRunStatePatch,
  RunState,
  RunStatus
} from '../../../shared/loop'
import { MemoryLoopRunStore, type LoopRunStore } from './LoopRunStore'

const TERMINAL_STATUSES: ReadonlySet<RunStatus> = new Set(['done', 'failed', 'killed'])
const ACTIVE_STATUSES: ReadonlySet<RunStatus> = new Set(['running', 'paused', 'awaiting-remote'])
/** Statuses that `resume` may re-enter as `running`. */
const RESUMABLE_STATUSES: ReadonlySet<RunStatus> = new Set([
  'paused',
  'awaiting-remote',
  // Crash recovery: a still-`running` row after restart is restorable.
  'running'
])

function emptyState(partial?: Partial<RunState>): RunState {
  return {
    status: partial?.status ?? 'idle',
    iteration: partial?.iteration ?? 0,
    budgetSpent: {
      tokens: partial?.budgetSpent?.tokens ?? 0,
      costUsd: partial?.budgetSpent?.costUsd ?? 0,
      wallClockMs: partial?.budgetSpent?.wallClockMs ?? 0
    },
    activeNodeId: partial?.activeNodeId ?? null,
    ...(partial?.pauseReason ? { pauseReason: partial.pauseReason } : {}),
    ...(partial?.error ? { error: partial.error } : {}),
    ...(partial?.pendingExecHandleId ? { pendingExecHandleId: partial.pendingExecHandleId } : {})
  }
}

export class LoopRunService {
  constructor(
    private readonly resolveRoot: () => string | null = getCurrentProjectPath,
    private readonly openStore: (projectPath: string) => LoopRunStore = () => {
      throw new Error(
        'LoopRunService was constructed without a store factory. Use createLoopRunService().'
      )
    }
  ) {}

  // ── Path / store ───────────────────────────────────────────────────────────

  private root(): string {
    const root = this.resolveRoot()
    if (!root) throw new Error('No project is open in Kleron.')
    return root
  }

  private store(): LoopRunStore {
    return this.openStore(this.root())
  }

  // ── Queries ────────────────────────────────────────────────────────────────

  get(runId: string): LoopRun | null {
    return this.store().getRun(runId)
  }

  read(runId: string): LoopRun {
    const run = this.get(runId)
    if (!run) throw new Error(`No loop run found with id "${runId}".`)
    return run
  }

  list(graphId?: string): LoopRun[] {
    return this.store().listRuns(graphId)
  }

  listIterations(runId: string): IterationRecord[] {
    // Ensure the run exists so callers get a clear miss rather than [].
    this.read(runId)
    return this.store().listIterations(runId)
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  /** Create an idle run for a graph. Does not start execution. */
  create(input: LoopRunCreate): LoopRun {
    const graphId = input.graphId?.trim()
    if (!graphId) throw new Error('A loop run requires a graphId.')

    const now = new Date().toISOString()
    const run: LoopRun = {
      id: input.id?.trim() || ulid(),
      graphId,
      state: emptyState(input.state),
      createdAt: now,
      updatedAt: now
    }
    // Force idle on create — start() is the only entry into running.
    run.state.status = 'idle'
    this.store().insertRun(run)
    return run
  }

  /** Transition idle → running. Sets startedAt on first start. */
  start(runId: string, activeNodeId?: string | null): LoopRun {
    const run = this.read(runId)
    if (run.state.status !== 'idle') {
      throw new Error(`Cannot start loop run "${runId}" from status "${run.state.status}".`)
    }
    const now = new Date().toISOString()
    run.state.status = 'running'
    delete run.state.pauseReason
    delete run.state.error
    if (activeNodeId !== undefined) run.state.activeNodeId = activeNodeId
    run.startedAt = run.startedAt ?? now
    run.updatedAt = now
    this.store().updateRun(run)
    return run
  }

  /** Pause a live run (running / awaiting-remote). */
  pause(runId: string, reason?: string): LoopRun {
    const run = this.read(runId)
    if (run.state.status !== 'running' && run.state.status !== 'awaiting-remote') {
      throw new Error(`Cannot pause loop run "${runId}" from status "${run.state.status}".`)
    }
    const now = new Date().toISOString()
    run.state.status = 'paused'
    if (reason?.trim()) run.state.pauseReason = reason.trim()
    run.updatedAt = now
    this.store().updateRun(run)
    return run
  }

  /**
   * Resume a paused (or crash-interrupted) run. Reloads the persisted
   * {@link RunState} so status / iteration / activeNode survive an app restart.
   */
  resume(runId: string): LoopRun {
    // Re-read from the store — this is the restart-restore path.
    const run = this.read(runId)
    if (!RESUMABLE_STATUSES.has(run.state.status)) {
      throw new Error(`Cannot resume loop run "${runId}" from status "${run.state.status}".`)
    }
    const now = new Date().toISOString()
    run.state.status = 'running'
    delete run.state.pauseReason
    // Keep pendingExecHandleId — awaiting-remote resume may still need to poll.
    run.updatedAt = now
    if (!run.startedAt) run.startedAt = now
    this.store().updateRun(run)
    return run
  }

  /** Graceful stop → done. */
  stop(runId: string): LoopRun {
    return this.terminate(runId, 'done', ACTIVE_STATUSES)
  }

  /** Hard kill → killed. Also accepts idle (cancel before start). */
  kill(runId: string): LoopRun {
    const allowed = new Set<RunStatus>([...ACTIVE_STATUSES, 'idle'])
    return this.terminate(runId, 'killed', allowed)
  }

  private terminate(
    runId: string,
    status: 'done' | 'killed' | 'failed',
    allowed: ReadonlySet<RunStatus>
  ): LoopRun {
    const run = this.read(runId)
    if (!allowed.has(run.state.status)) {
      throw new Error(
        `Cannot ${status === 'killed' ? 'kill' : 'stop'} loop run "${runId}" from status "${run.state.status}".`
      )
    }
    if (TERMINAL_STATUSES.has(run.state.status)) return run

    const now = new Date().toISOString()
    run.state.status = status
    delete run.state.pauseReason
    delete run.state.pendingExecHandleId
    run.endedAt = now
    run.updatedAt = now
    this.store().updateRun(run)
    return run
  }

  // ── Runtime writers ────────────────────────────────────────────────────────

  /**
   * Persist a partial cursor update without a lifecycle transition.
   * Used by OuroRuntime (LM-09) for iteration bumps, budget, awaiting-remote, etc.
   */
  saveState(runId: string, patch: LoopRunStatePatch): LoopRun {
    const run = this.read(runId)
    if (TERMINAL_STATUSES.has(run.state.status) && patch.status === undefined) {
      throw new Error(`Cannot update state of terminated loop run "${runId}".`)
    }

    if (patch.status !== undefined) run.state.status = patch.status
    if (patch.iteration !== undefined) run.state.iteration = patch.iteration
    if (patch.budgetSpent !== undefined) {
      run.state.budgetSpent = { ...run.state.budgetSpent, ...patch.budgetSpent }
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'activeNodeId')) {
      run.state.activeNodeId = patch.activeNodeId ?? null
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'pauseReason')) {
      const next = patch.pauseReason?.trim() || undefined
      if (next) run.state.pauseReason = next
      else delete run.state.pauseReason
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'error')) {
      const next = patch.error?.trim() || undefined
      if (next) run.state.error = next
      else delete run.state.error
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'pendingExecHandleId')) {
      const next = patch.pendingExecHandleId?.trim() || undefined
      if (next) run.state.pendingExecHandleId = next
      else delete run.state.pendingExecHandleId
    }

    if (
      run.state.status === 'done' ||
      run.state.status === 'failed' ||
      run.state.status === 'killed'
    ) {
      run.endedAt = run.endedAt ?? new Date().toISOString()
    }

    run.updatedAt = new Date().toISOString()
    this.store().updateRun(run)
    return run
  }

  /** Insert or update one iteration row (node visit). */
  upsertIteration(record: IterationRecord): IterationRecord {
    if (!record.id?.trim()) throw new Error('Iteration record requires an id.')
    if (!record.runId?.trim()) throw new Error('Iteration record requires a runId.')
    this.read(record.runId)
    this.store().upsertIteration(record)
    return record
  }

  /** Delete a run and its iterations (CASCADE). */
  delete(runId: string): boolean {
    return this.store().deleteRun(runId)
  }
}

/**
 * Production factory: binds the open-project chat.db via a lazy require so this
 * module stays importable under vitest (better-sqlite3 is Electron-ABI only).
 */
export function createLoopRunService(
  resolveRoot: () => string | null = getCurrentProjectPath
): LoopRunService {
  return new LoopRunService(resolveRoot, (projectPath) => {
    // Lazy require avoids pulling Electron `app` into unit-test graphs.
    const { getChatDatabase } =
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('../ChatDatabase') as typeof import('../ChatDatabase')
    const { SqliteLoopRunStore } =
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('./LoopRunStore') as typeof import('./LoopRunStore')
    return new SqliteLoopRunStore(getChatDatabase(projectPath))
  })
}

/** Shared singleton bound to the currently-open project. */
export const loopRunService = createLoopRunService()

/** Test helper: service backed by a shared in-memory store. */
export function createMemoryLoopRunService(
  resolveRoot: () => string | null = () => '/tmp/kleron-loop-test'
): { service: LoopRunService; store: MemoryLoopRunStore } {
  const store = new MemoryLoopRunStore()
  const service = new LoopRunService(resolveRoot, () => store)
  return { service, store }
}
