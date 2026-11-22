// familiar/squad/SquadStore.ts — the squad's job records and pauses, in
// `userData/familiar/squad.db` (spec-familiar-squad §4, §10). Apart from the
// old `familiar.db` so the old engine can be deleted without touching it (R16).
// Electron-free: tests run it on node:sqlite.

import type {
  FamiliarId,
  Job,
  JobParkedBy,
  JobState,
  SquadTrigger
} from '../../../shared/familiar/squad'
import type { FamiliarDb } from '../store'

interface JobRow {
  id: string
  familiar: string
  space_id: string
  card_id: string | null
  trigger: string
  title: string
  brief: string
  branch: string
  worktree: string | null
  chat_id: string | null
  state: string
  wait_reason: string | null
  parked_by: string | null
  checkpoint: string | null
  pr_url: string | null
  brand: string | null
  cost_usd: number
  cost_base_usd: number
  paid: number
  tries: number
  created_at: number
  started_at: number | null
  ended_at: number | null
}

const COLUMNS: Record<keyof Omit<Job, 'id'>, keyof JobRow> = {
  familiar: 'familiar',
  spaceId: 'space_id',
  cardId: 'card_id',
  trigger: 'trigger',
  title: 'title',
  brief: 'brief',
  branch: 'branch',
  worktree: 'worktree',
  chatId: 'chat_id',
  state: 'state',
  waitReason: 'wait_reason',
  parkedBy: 'parked_by',
  checkpoint: 'checkpoint',
  prUrl: 'pr_url',
  brand: 'brand',
  costUsd: 'cost_usd',
  costBaseUsd: 'cost_base_usd',
  paid: 'paid',
  tries: 'tries',
  createdAt: 'created_at',
  startedAt: 'started_at',
  endedAt: 'ended_at'
}

/** A field as SQLite stores it: JSON for objects, 0/1 for booleans, null for absent. */
function toColumn(key: keyof Omit<Job, 'id'>, value: unknown): unknown {
  if (value === undefined || value === null) return null
  if (key === 'trigger' || key === 'checkpoint') return JSON.stringify(value)
  if (typeof value === 'boolean') return value ? 1 : 0
  return value
}

function parseJson<T>(raw: string | null): T | undefined {
  if (!raw) return undefined
  try {
    return JSON.parse(raw) as T
  } catch {
    return undefined
  }
}

function rowToJob(row: JobRow): Job {
  const job: Job = {
    id: row.id,
    familiar: row.familiar,
    spaceId: row.space_id,
    trigger: parseJson<SquadTrigger | 'message'>(row.trigger) ?? 'message',
    title: row.title,
    brief: row.brief,
    branch: row.branch,
    worktree: row.worktree,
    chatId: row.chat_id,
    state: row.state as JobState,
    costUsd: row.cost_usd,
    costBaseUsd: row.cost_base_usd,
    paid: row.paid === 1,
    tries: row.tries,
    createdAt: row.created_at
  }
  if (row.card_id) job.cardId = row.card_id
  if (row.wait_reason) job.waitReason = row.wait_reason
  if (row.parked_by) job.parkedBy = row.parked_by as JobParkedBy
  const checkpoint = parseJson<Job['checkpoint']>(row.checkpoint)
  if (checkpoint) job.checkpoint = checkpoint
  if (row.pr_url) job.prUrl = row.pr_url
  if (row.brand) job.brand = row.brand
  if (row.started_at !== null) job.startedAt = row.started_at
  if (row.ended_at !== null) job.endedAt = row.ended_at
  return job
}

/** An update: `null` clears an optional field. */
export type JobPatch = { [K in keyof Omit<Job, 'id'>]?: Job[K] | null }

/** The squad-wide pause target. */
const SQUAD = '*'

export class SquadStore {
  constructor(private readonly db: FamiliarDb) {}

  insertJob(job: Job): void {
    const keys = Object.keys(COLUMNS) as (keyof Omit<Job, 'id'>)[]
    const cols = ['id', ...keys.map((k) => COLUMNS[k])]
    this.db
      .prepare(
        `INSERT INTO squad_jobs (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`
      )
      .run(job.id, ...keys.map((k) => toColumn(k, job[k])))
  }

  getJob(id: string): Job | null {
    const row = this.db.prepare('SELECT * FROM squad_jobs WHERE id = ?').get(id) as
      | JobRow
      | undefined
    return row ? rowToJob(row) : null
  }

  /** Apply `patch` and return the job as stored, or null when there is no such job. */
  updateJob(id: string, patch: JobPatch): Job | null {
    const keys = (Object.keys(patch) as (keyof JobPatch)[]).filter((k) => k in COLUMNS)
    if (keys.length > 0) {
      this.db
        .prepare(
          `UPDATE squad_jobs SET ${keys.map((k) => `${COLUMNS[k]} = ?`).join(', ')} WHERE id = ?`
        )
        .run(...keys.map((k) => toColumn(k, patch[k])), id)
    }
    return this.getJob(id)
  }

  /** Jobs in `states` (all when omitted), oldest first. */
  listJobs(states?: readonly JobState[]): Job[] {
    const rows = (
      states
        ? this.db
            .prepare(
              `SELECT * FROM squad_jobs WHERE state IN (${states.map(() => '?').join(', ')}) ORDER BY created_at, id`
            )
            .all(...states)
        : this.db.prepare('SELECT * FROM squad_jobs ORDER BY created_at, id').all()
    ) as JobRow[]
    return rows.map(rowToJob)
  }

  /** Paid spend by jobs created since `since` (epoch ms): what the allowance has drawn. */
  paidSpendSince(since: number): number {
    const row = this.db
      .prepare(
        'SELECT COALESCE(SUM(cost_usd), 0) AS spent FROM squad_jobs WHERE paid = 1 AND created_at >= ?'
      )
      .get(since) as { spent: number } | undefined
    return row?.spent ?? 0
  }

  // ── Pauses (U18) ──────────────────────────────────────────────────────────

  pauses(): { squad: boolean; familiars: Set<FamiliarId> } {
    const targets = (
      this.db.prepare('SELECT target FROM squad_pauses').all() as {
        target: string
      }[]
    ).map((r) => r.target)
    return {
      squad: targets.includes(SQUAD),
      familiars: new Set(targets.filter((t) => t !== SQUAD))
    }
  }

  /** Pause or unpause the squad (`familiar` omitted) or one Familiar. */
  setPaused(on: boolean, familiar?: FamiliarId, at = Date.now()): void {
    const target = familiar ?? SQUAD
    if (on) {
      this.db
        .prepare('INSERT OR IGNORE INTO squad_pauses (target, at) VALUES (?, ?)')
        .run(target, at)
    } else {
      this.db.prepare('DELETE FROM squad_pauses WHERE target = ?').run(target)
    }
  }
}
