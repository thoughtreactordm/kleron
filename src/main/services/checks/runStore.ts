// =============================================================================
// Check run persistence (WS43-7) — storage-agnostic, like taskWorktreeBindings
// =============================================================================
// The runner writes through a small `CheckRunStore`. Production wires the
// per-project chat.db (`check_runs`, migration 022); tests wire memory or
// node:sqlite. Only a capped tail of each check's output is kept here.
// =============================================================================

import type Database from 'better-sqlite3'
import type { CheckRun } from '../../../shared/checks'

/** Runs kept per project; older rows are pruned on write. */
export const CHECK_RUNS_KEPT = 200

export interface CheckRunStore {
  /** Insert or replace a run and its per-check output tails. */
  save(run: CheckRun, tails: Record<string, string>): void
  get(id: string): CheckRun | null
  /** Output tail of one check of a run, or null. */
  tail(id: string, checkName: string): string | null
  /** Output tails for all checks of a run. */
  tails?(id: string): Record<string, string>
  /** Newest first. */
  latestForCard(cardId: string, limit?: number): CheckRun[]
  latestForDir(dir: string, limit?: number): CheckRun[]
  /** The newest runs in the project, newest first. */
  recent(limit: number): CheckRun[]
  /** Remove a run by id; returns true if a row was deleted. */
  delete(id: string): boolean
}

interface CheckRunRow {
  data: string
  output_tail?: string
}

function rowToRun(row: CheckRunRow): CheckRun | null {
  try {
    return JSON.parse(row.data) as CheckRun
  } catch (err) {
    console.warn('[checks] unreadable check run row', err)
    return null
  }
}

export class SqliteCheckRunStore implements CheckRunStore {
  constructor(private readonly db: Database.Database) {}

  save(run: CheckRun, tails: Record<string, string>): void {
    this.db
      .prepare(
        `INSERT INTO check_runs (id, dir, card_id, stage, status, started_at, data, output_tail)
         VALUES (@id, @dir, @cardId, @stage, @status, @startedAt, @data, @tails)
         ON CONFLICT(id) DO UPDATE SET
           status      = excluded.status,
           started_at  = excluded.started_at,
           data        = excluded.data,
           output_tail = excluded.output_tail`
      )
      .run({
        id: run.id,
        dir: run.dir,
        cardId: run.cardId,
        stage: run.stage,
        status: run.status,
        startedAt: run.startedAt,
        data: JSON.stringify(run),
        tails: JSON.stringify(tails)
      })
    this.db
      .prepare(
        `DELETE FROM check_runs WHERE id NOT IN
           (SELECT id FROM check_runs ORDER BY started_at DESC LIMIT ${CHECK_RUNS_KEPT})`
      )
      .run()
  }

  get(id: string): CheckRun | null {
    const row = this.db.prepare('SELECT data FROM check_runs WHERE id = ?').get(id) as
      CheckRunRow | undefined
    return row ? rowToRun(row) : null
  }

  tail(id: string, checkName: string): string | null {
    const all = this.tails(id)
    return checkName in all ? all[checkName] : null
  }

  tails(id: string): Record<string, string> {
    const row = this.db.prepare('SELECT output_tail FROM check_runs WHERE id = ?').get(id) as
      { output_tail: string } | undefined
    if (!row) return {}
    try {
      const parsed = JSON.parse(row.output_tail) as Record<string, string>
      return parsed && typeof parsed === 'object' ? parsed : {}
    } catch (err) {
      console.warn('[checks] unreadable check output tail', err)
      return {}
    }
  }

  latestForCard(cardId: string, limit = 1): CheckRun[] {
    return this.latest('card_id', cardId, limit)
  }

  latestForDir(dir: string, limit = 1): CheckRun[] {
    return this.latest('dir', dir, limit)
  }

  recent(limit: number): CheckRun[] {
    const rows = this.db
      .prepare('SELECT data FROM check_runs ORDER BY started_at DESC LIMIT ?')
      .all(limit) as CheckRunRow[]
    return rows.map(rowToRun).filter((r): r is CheckRun => r !== null)
  }

  delete(id: string): boolean {
    const info = this.db.prepare('DELETE FROM check_runs WHERE id = ?').run(id)
    return info.changes > 0
  }

  private latest(column: 'card_id' | 'dir', value: string, limit: number): CheckRun[] {
    const rows = this.db
      .prepare(`SELECT data FROM check_runs WHERE ${column} = ? ORDER BY started_at DESC LIMIT ?`)
      .all(value, limit) as CheckRunRow[]
    return rows.map(rowToRun).filter((r): r is CheckRun => r !== null)
  }
}
