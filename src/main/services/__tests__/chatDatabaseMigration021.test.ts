// @vitest-environment node
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'

// Migration 021 (WS48-5): the chat-list sort index, and subagent_runs.status
// promoted out of the JSON so countSubagentRuns stops scanning every row.

const dir = mkdtempSync(join(tmpdir(), 'kleron-migration-021-'))
vi.mock('electron', () => ({ app: { getPath: () => dir } }))

// better-sqlite3 is built for Electron's ABI, so ChatDatabase's own require of
// it gets node:sqlite behind the few better-sqlite3 methods it calls.
vi.mock('module', async (importOriginal) => {
  const actual = await importOriginal<typeof import('module')>()
  class BetterSqliteShim {
    private db: DatabaseSync
    constructor(file: string) {
      this.db = new DatabaseSync(file)
    }
    pragma(sql: string): void {
      this.db.exec(`PRAGMA ${sql}`)
    }
    exec(sql: string): void {
      this.db.exec(sql)
    }
    prepare(sql: string): ReturnType<DatabaseSync['prepare']> {
      return this.db.prepare(sql)
    }
    // Nested calls become savepoints, as in better-sqlite3.
    private depth = 0
    transaction(fn: () => void): () => void {
      return () => {
        const name = `sp${this.depth}`
        this.db.exec(this.depth ? `SAVEPOINT ${name}` : 'BEGIN')
        this.depth++
        try {
          fn()
          this.depth--
          this.db.exec(this.depth ? `RELEASE ${name}` : 'COMMIT')
        } catch (err) {
          this.depth--
          this.db.exec(this.depth ? `ROLLBACK TO ${name}; RELEASE ${name}` : 'ROLLBACK')
          throw err
        }
      }
    }
    close(): void {
      this.db.close()
    }
  }
  const createRequire = (from: string): NodeJS.Require => {
    const real = actual.createRequire(from)
    return Object.assign(
      (id: string) => (id === 'better-sqlite3' ? BetterSqliteShim : real(id)),
      real
    ) as NodeJS.Require
  }
  return { ...actual, default: { ...actual, createRequire }, createRequire }
})

import {
  chatDbDir,
  closeAllChatDatabases,
  countSubagentRuns,
  getChatDatabase,
  hashProjectPath,
  upsertSubagentRun
} from '../ChatDatabase'
import type { BackgroundTask } from '../../../shared/streamEvents'

const PROJECT = 'C:/projects/migration-021'
const SQL_DIR = join(__dirname, '..', 'migrations', 'sql')

/** Apply the chat migrations before `upTo` (exclusive), recorded as the runner records them. */
function migrateBefore(db: DatabaseSync, upTo: string): void {
  db.exec(
    'CREATE TABLE _migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, appliedAt INTEGER NOT NULL)'
  )
  for (const name of readdirSync(SQL_DIR).sort()) {
    if (name >= upTo) continue
    db.exec(readFileSync(join(SQL_DIR, name), 'utf8'))
    db.prepare('INSERT INTO _migrations (name, appliedAt) VALUES (?, 1)').run(name)
  }
}

/** A chat.db as an install before 021 left it, with one conversation's runs and a corrupt row. */
function seedPre021(): void {
  const folder = chatDbDir(hashProjectPath(PROJECT))
  mkdirSync(folder, { recursive: true })
  const db = new DatabaseSync(join(folder, 'chat.db'))
  migrateBefore(db, '021')
  const conv = db.prepare(
    `INSERT INTO conversations (id, title, createdAt, updatedAt) VALUES (?, 't', 1, 1)`
  )
  conv.run('c1')
  conv.run('c2')
  const run = db.prepare(
    'INSERT INTO subagent_runs (conversationId, taskId, data, updatedAt) VALUES (?, ?, ?, 1)'
  )
  const snapshot = (status?: string): string =>
    JSON.stringify({ task: status ? { id: 'x', status } : { id: 'x' }, steps: [] })
  run.run('c1', 't1', snapshot('failed'))
  run.run('c1', 't2', snapshot('running'))
  run.run('c1', 't3', snapshot())
  run.run('c2', 't4', 'not json')
  db.close()
}

afterEach(() => {
  closeAllChatDatabases()
  rmSync(join(dir, 'chat'), { recursive: true, force: true })
})

describe('migration 021', () => {
  it('backfills subagent_runs.status from the JSON, NULL for a corrupt row', () => {
    seedPre021()
    const rows = getChatDatabase(PROJECT)
      .prepare('SELECT taskId, status FROM subagent_runs ORDER BY taskId')
      .all()
    expect(rows.map((r) => ({ ...(r as object) }))).toEqual([
      { taskId: 't1', status: 'failed' },
      { taskId: 't2', status: 'running' },
      { taskId: 't3', status: '' },
      { taskId: 't4', status: null }
    ])
  })

  it('counts runs from the column exactly as the JSON scan did', () => {
    seedPre021()
    expect(countSubagentRuns(PROJECT)).toEqual({ c1: { total: 3, failed: 1, interrupted: 1 } })
  })

  it('writes the status column with every upsert', () => {
    seedPre021()
    const task = { id: 't2', status: 'failed' } as unknown as BackgroundTask
    upsertSubagentRun(PROJECT, { conversationId: 'c1', taskId: 't2', task, steps: [] })
    expect(countSubagentRuns(PROJECT)).toEqual({ c1: { total: 3, failed: 2, interrupted: 0 } })
  })

  it('serves the chat-list sort and the run counts from indexes', () => {
    const db = getChatDatabase(PROJECT)
    const plan = (sql: string): string =>
      db
        .prepare(`EXPLAIN QUERY PLAN ${sql}`)
        .all()
        .map((r) => (r as { detail: string }).detail)
        .join('\n')
    const list = plan('SELECT * FROM conversations ORDER BY pinned DESC, updatedAt DESC')
    expect(list).toContain('idx_conversations_pinned_updated')
    expect(list).not.toContain('TEMP B-TREE')
    expect(
      plan(
        `SELECT conversationId, COUNT(*) FROM subagent_runs WHERE status IS NOT NULL GROUP BY conversationId`
      )
    ).toContain('idx_subagent_runs_status')
  })
})
