// @vitest-environment node
import { readFileSync } from 'fs'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import type Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import type { CheckRun } from '../../../../shared/checks'
import { CHECK_RUNS_KEPT, SqliteCheckRunStore } from '../runStore'
import { summarizeRun } from '../../../../shared/checks'

// better-sqlite3 is built for Electron's ABI; node:sqlite answers the
// prepare/run/get/all calls the store makes.
function openDb(): { db: DatabaseSync; store: SqliteCheckRunStore } {
  const db = new DatabaseSync(':memory:')
  db.exec(readFileSync(join(__dirname, '../../migrations/sql/022_check_runs.sql'), 'utf8'))
  return { db, store: new SqliteCheckRunStore(db as unknown as Database.Database) }
}

function openStore(): SqliteCheckRunStore {
  return openDb().store
}

const run = (id: string, startedAt: number, over: Partial<CheckRun> = {}): CheckRun => ({
  id,
  dir: '/work/wt-1',
  pmRoot: '/work/kleron',
  cardId: 'card-1',
  stage: 'verify',
  status: 'passed',
  sharedCheckout: false,
  startedAt,
  results: [],
  ...over
})

describe('SqliteCheckRunStore', () => {
  it('saves, updates and reads back a run with its output tails', () => {
    const store = openStore()
    store.save(run('a', 1, { status: 'running' }), {})
    store.save(run('a', 1, { status: 'failed', digest: 'Checks failed' }), { lint: 'tail text' })
    expect(store.get('a')).toMatchObject({ status: 'failed', digest: 'Checks failed' })
    expect(store.tail('a', 'lint')).toBe('tail text')
    expect(store.tail('a', 'test')).toBeNull()
    expect(store.get('missing')).toBeNull()
  })

  it('round-trips conversationId, trigger, cancelReason and reads legacy rows cleanly', () => {
    const { db, store } = openDb()
    store.save(
      run('r-new', 10, {
        status: 'cancelled',
        conversationId: 'conv-42',
        trigger: 'verify',
        cancelReason: 'user'
      }),
      {}
    )
    expect(store.get('r-new')).toMatchObject({
      status: 'cancelled',
      conversationId: 'conv-42',
      trigger: 'verify',
      cancelReason: 'user'
    })

    // Legacy row written before WS70-1 fields existed.
    const legacy = {
      id: 'r-legacy',
      dir: '/work/wt-1',
      pmRoot: '/work/kleron',
      cardId: 'card-1',
      stage: 'verify',
      status: 'passed',
      sharedCheckout: false,
      startedAt: 5,
      results: []
    }
    db.prepare(
      `INSERT INTO check_runs (id, dir, card_id, stage, status, started_at, data, output_tail)
       VALUES (?, ?, ?, ?, ?, ?, ?, '{}')`
    ).run(
      legacy.id,
      legacy.dir,
      legacy.cardId,
      legacy.stage,
      legacy.status,
      legacy.startedAt,
      JSON.stringify(legacy)
    )

    const loaded = store.get('r-legacy')
    expect(loaded).toMatchObject({ id: 'r-legacy', status: 'passed' })
    expect(loaded?.conversationId).toBeUndefined()
    expect(loaded?.trigger).toBeUndefined()
    expect(loaded?.cancelReason).toBeUndefined()
  })

  it('summarizeRun threads conversationId, trigger, cancelReason and per-check failureCount', () => {
    const summary = summarizeRun(
      run('r-sum', 100, {
        status: 'failed',
        conversationId: 'conv-1',
        trigger: 'tool',
        cancelReason: 'user',
        results: [
          {
            name: 'typecheck',
            command: 'tsc',
            parser: 'lines',
            blocking: 'hard',
            status: 'failed',
            exitCode: 2,
            durationMs: 1200,
            failures: [],
            failureCount: 4
          },
          {
            name: 'lint',
            command: 'eslint',
            parser: 'lines',
            blocking: 'override',
            status: 'passed',
            exitCode: 0,
            durationMs: 500,
            failures: [],
            failureCount: 0
          }
        ]
      })
    )
    expect(summary).toMatchObject({
      id: 'r-sum',
      conversationId: 'conv-1',
      trigger: 'tool',
      cancelReason: 'user',
      checks: [
        { name: 'typecheck', status: 'failed', durationMs: 1200, failureCount: 4 },
        { name: 'lint', status: 'passed', durationMs: 500, failureCount: 0 }
      ]
    })
  })

  it('lists the newest runs for a card and a directory', () => {
    const store = openStore()
    store.save(run('old', 1), {})
    store.save(run('new', 2), {})
    store.save(run('other', 3, { cardId: 'card-2', dir: '/work/kleron' }), {})
    expect(store.latestForCard('card-1', 5).map((r) => r.id)).toEqual(['new', 'old'])
    expect(store.latestForDir('/work/kleron').map((r) => r.id)).toEqual(['other'])
  })

  it(`keeps the newest ${CHECK_RUNS_KEPT} runs`, () => {
    const store = openStore()
    for (let i = 0; i <= CHECK_RUNS_KEPT; i++) store.save(run(`r${i}`, i), {})
    expect(store.get('r0')).toBeNull()
    expect(store.get(`r${CHECK_RUNS_KEPT}`)).not.toBeNull()
  })

  it('deletes a stored run by id and reports whether a row was removed', () => {
    const store = openStore()
    store.save(run('keep', 1), { lint: 'ok' })
    store.save(run('drop', 2), { lint: 'fail' })

    expect(store.delete('drop')).toBe(true)
    expect(store.delete('drop')).toBe(false)
    expect(store.get('drop')).toBeNull()
    expect(store.tail('drop', 'lint')).toBeNull()
    expect(store.get('keep')).not.toBeNull()
  })
})
