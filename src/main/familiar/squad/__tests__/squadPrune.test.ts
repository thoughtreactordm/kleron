// @vitest-environment node
import { DatabaseSync } from 'node:sqlite'
import type Database from 'better-sqlite3'
import { beforeEach, describe, expect, it } from 'vitest'
import { applyMigrations } from '../../../services/migrations/MigrationRunner'
import { SquadStore, type FamiliarDb } from '../SquadStore'

// squad.db keeps `storage.historyRetentionDays` of finished history (WS48-5): what nothing acts on
// again goes, and anything that still waits on you or feeds routing stays.

const squadSql = import.meta.glob('../sql/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>

const NOW = 1_800_000_000_000
/** The default `storage.historyRetentionDays`: 90. */
const SQUAD_HISTORY_RETENTION_MS = 90 * 24 * 60 * 60 * 1000
const OLD = NOW - SQUAD_HISTORY_RETENTION_MS - 1
const RECENT = NOW - 1000

let db: DatabaseSync
let store: SquadStore

beforeEach(() => {
  db = new DatabaseSync(':memory:')
  const shim = {
    exec: (sql: string) => db.exec(sql),
    prepare: (sql: string) => db.prepare(sql),
    transaction: (fn: () => void) => () => {
      db.exec('BEGIN')
      try {
        fn()
        db.exec('COMMIT')
      } catch (err) {
        db.exec('ROLLBACK')
        throw err
      }
    }
  }
  applyMigrations(shim as unknown as Database.Database, squadSql)
  store = new SquadStore(db as unknown as FamiliarDb)
})

function job(id: string, state: string, endedAt: number, prState: string | null = null): void {
  db.prepare(
    `INSERT INTO squad_jobs (id, familiar, space_id, trigger, title, brief, branch, state, pr_state, created_at, ended_at)
     VALUES (?, 'pip', 's1', '"message"', 't', 'b', 'br', ?, ?, ?, ?)`
  ).run(id, state, prState, endedAt, endedAt)
}

function ask(id: string, state: string, at: number): void {
  db.prepare(
    `INSERT INTO squad_asks (id, job_id, kind, ask, raised_by, state, created_at, resolved_at)
     VALUES (?, NULL, 'stuck', '{}', 'host', ?, ?, ?)`
  ).run(id, state, at, state === 'open' ? null : at)
}

function route(
  id: string,
  state: string,
  by: string | null,
  jobId: string | null,
  at: number
): void {
  db.prepare(
    `INSERT INTO squad_routes (id, space_id, card_id, title, state, by, job_id, created_at, updated_at)
     VALUES (?, 's1', ?, 't', ?, ?, ?, ?, ?)`
  ).run(id, `card-${id}`, state, by, jobId, at, at)
}

const ids = (table: string): string[] =>
  db
    .prepare(`SELECT id FROM ${table} ORDER BY id`)
    .all()
    .map((r) => String((r as { id: unknown }).id))

describe('SquadStore.prune', () => {
  it('drops finished jobs past the window, keeping waiting ones and open PRs', () => {
    job('done-old', 'done', OLD)
    job('taken-old', 'taken-over', OLD)
    job('cancelled-old', 'cancelled', OLD)
    job('done-recent', 'done', RECENT)
    job('done-open-pr', 'done', OLD, 'open')
    job('stuck-old', 'stuck', OLD)
    job('parked-old', 'parked', OLD)
    job('review-old', 'in-review', OLD)

    store.prune(NOW - SQUAD_HISTORY_RETENTION_MS)

    expect(ids('squad_jobs')).toEqual([
      'done-open-pr',
      'done-recent',
      'parked-old',
      'review-old',
      'stuck-old'
    ])
  })

  it('drops closed asks past the window and keeps open ones', () => {
    ask('done-old', 'done', OLD)
    ask('dismissed-old', 'dismissed', OLD)
    ask('open-old', 'open', OLD)
    ask('done-recent', 'done', RECENT)

    store.prune(NOW - SQUAD_HISTORY_RETENTION_MS)

    expect(ids('squad_asks')).toEqual(['done-recent', 'open-old'])
  })

  it('keeps your routing answers, open routes and routes whose job is still kept', () => {
    job('live', 'stuck', OLD)
    route('picked-old', 'picked', 'jev', null, OLD)
    route('cancelled-old', 'cancelled', null, null, OLD)
    route('answered-old', 'picked', 'you', null, OLD)
    route('asked-old', 'asked', null, null, OLD)
    route('picked-live-job', 'picked', 'jev', 'live', OLD)
    route('picked-recent', 'picked', 'jev', null, RECENT)

    store.prune(NOW - SQUAD_HISTORY_RETENTION_MS)

    expect(ids('squad_routes')).toEqual([
      'answered-old',
      'asked-old',
      'picked-live-job',
      'picked-recent'
    ])
  })

  it('keeps the newest brief however old, and a hand-off whose filing job is kept', () => {
    const brief = db.prepare(
      `INSERT INTO squad_briefs (job_id, familiar, body, at) VALUES (?, 'pip', 'b', ?)`
    )
    brief.run('b1', OLD - 10)
    brief.run('b2', OLD)
    job('filer', 'stuck', OLD)
    const handoff = db.prepare(
      `INSERT INTO squad_handoffs (id, space_id, card_id, familiar, from_job_id, from_label, depth, created_at)
       VALUES (?, 's1', ?, 'pip', ?, 'l', 1, ?)`
    )
    handoff.run('h-gone', 'c1', 'gone', OLD)
    handoff.run('h-kept', 'c2', 'filer', OLD)

    store.prune(NOW - SQUAD_HISTORY_RETENTION_MS)

    expect(
      db
        .prepare('SELECT job_id FROM squad_briefs')
        .all()
        .map((r) => (r as { job_id: string }).job_id)
    ).toEqual(['b2'])
    expect(ids('squad_handoffs')).toEqual(['h-kept'])
  })

  it('drops old chat-app refs but keeps an ask ref not yet settled', () => {
    const ref = db.prepare(
      `INSERT INTO connector_refs (provider, kind, item_id, channel_id, message_id, created_at, settled_at)
       VALUES ('discord', ?, ?, 'ch', 'm', ?, ?)`
    )
    ref.run('brief', 'day-old', OLD, null)
    ref.run('ask', 'settled-old', OLD, OLD)
    ref.run('ask', 'unsettled-old', OLD, null)
    ref.run('brief', 'day-recent', RECENT, null)

    const removed = store.prune(NOW - SQUAD_HISTORY_RETENTION_MS)

    expect(
      db
        .prepare('SELECT item_id FROM connector_refs ORDER BY item_id')
        .all()
        .map((r) => (r as { item_id: string }).item_id)
    ).toEqual(['day-recent', 'unsettled-old'])
    expect(removed).toBe(2)
  })
})
