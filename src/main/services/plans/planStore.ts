// =============================================================================
// Pending plans (WS43-8) — storage-agnostic, like taskWorktreeBindings
// =============================================================================
// `kleron_plan_propose` records a planning card's proposal here until the owner
// approves or rejects it (WS43-10). One per card: a new proposal replaces the
// old. Production wires the per-project chat.db (`pending_plans`, migration
// 023); tests wire node:sqlite.
// =============================================================================

import type Database from 'better-sqlite3'
import type { PendingPlan } from '../../../shared/plans'
import { getChatDatabase } from '../ChatDatabase'

export interface PendingPlanStore {
  /** The card's pending plan, or null. */
  get(taskId: string): PendingPlan | null
  /** Record a proposal, replacing any the card had. */
  put(plan: PendingPlan): void
  /** Drop the card's pending plan; a no-op when it has none. */
  remove(taskId: string): void
  /** Every pending plan, oldest first. */
  all(): PendingPlan[]
}

function rowToPlan(row: { data: string }): PendingPlan | null {
  try {
    return JSON.parse(row.data) as PendingPlan
  } catch (err) {
    console.warn('[plans] unreadable pending plan row', err)
    return null
  }
}

export class SqlitePendingPlanStore implements PendingPlanStore {
  constructor(private readonly db: Database.Database) {}

  get(taskId: string): PendingPlan | null {
    const row = this.db.prepare('SELECT data FROM pending_plans WHERE task_id = ?').get(taskId) as
      { data: string } | undefined
    return row ? rowToPlan(row) : null
  }

  put(plan: PendingPlan): void {
    this.db
      .prepare(
        `INSERT INTO pending_plans (task_id, plan_id, proposed_at, data)
         VALUES (@taskId, @planId, @proposedAt, @data)
         ON CONFLICT(task_id) DO UPDATE SET
           plan_id     = excluded.plan_id,
           proposed_at = excluded.proposed_at,
           data        = excluded.data`
      )
      .run({
        taskId: plan.taskId,
        planId: plan.id,
        proposedAt: plan.proposedAt,
        data: JSON.stringify(plan)
      })
  }

  remove(taskId: string): void {
    this.db.prepare('DELETE FROM pending_plans WHERE task_id = ?').run(taskId)
  }

  all(): PendingPlan[] {
    const rows = this.db
      .prepare('SELECT data FROM pending_plans ORDER BY proposed_at ASC')
      .all() as Array<{ data: string }>
    return rows.map(rowToPlan).filter((p): p is PendingPlan => p !== null)
  }
}

/** The pending plans of the project at `pmRoot`. */
export function pendingPlansFor(pmRoot: string): PendingPlanStore {
  return new SqlitePendingPlanStore(getChatDatabase(pmRoot))
}
