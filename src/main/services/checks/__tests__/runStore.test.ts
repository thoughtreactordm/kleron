// @vitest-environment node
import { readFileSync } from 'fs'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import type Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import type { CheckRun } from '../../../../shared/checks'
import { CHECK_RUNS_KEPT, SqliteCheckRunStore } from '../runStore'

// better-sqlite3 is built for Electron's ABI; node:sqlite answers the
// prepare/run/get/all calls the store makes.
function openStore(): SqliteCheckRunStore {
  const db = new DatabaseSync(':memory:')
  db.exec(readFileSync(join(__dirname, '../../migrations/sql/022_check_runs.sql'), 'utf8'))
  return new SqliteCheckRunStore(db as unknown as Database.Database)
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
})
