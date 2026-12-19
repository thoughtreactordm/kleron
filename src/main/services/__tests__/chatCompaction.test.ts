// @vitest-environment node
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'

// Migration 027 + checkpoint CRUD (WS62-1, spec-chat-compaction CC2/CC6).

const dir = mkdtempSync(join(tmpdir(), 'kleron-chat-compaction-'))
vi.mock('electron', () => ({ app: { getPath: () => dir } }))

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
  adoptConversations,
  chatDbDir,
  closeAllChatDatabases,
  createConversation,
  deleteConversation,
  getChatDatabase,
  getLatestCompactionCheckpoint,
  hashProjectPath,
  incrementCompactionCount,
  insertCompactionCheckpoint,
  updateCompactionCheckpoint
} from '../ChatDatabase'

const PROJECT = '/projects/ws62-chat-compaction'
const OTHER_PROJECT = '/projects/ws62-other-project'
const SQL_DIR = join(__dirname, '..', 'migrations', 'sql')

afterEach(() => {
  closeAllChatDatabases()
  rmSync(join(dir, 'chat'), { recursive: true, force: true })
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

/** A chat.db as an install before 027 left it, holding one conversation. */
function seedPre027(): void {
  const folder = chatDbDir(hashProjectPath(PROJECT))
  mkdirSync(folder, { recursive: true })
  const db = new DatabaseSync(join(folder, 'chat.db'))
  db.exec(
    'CREATE TABLE _migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, appliedAt INTEGER NOT NULL)'
  )
  for (const name of readdirSync(SQL_DIR).sort()) {
    if (name >= '027') continue
    db.exec(readFileSync(join(SQL_DIR, name), 'utf8'))
    db.prepare('INSERT INTO _migrations (name, appliedAt) VALUES (?, 1)').run(name)
  }
  db.prepare(
    `INSERT INTO conversations (id, title, createdAt, updatedAt) VALUES ('old', 't', 1, 1)`
  ).run()
  db.close()
}

describe('migration 027: chat compaction', () => {
  it('applies on an existing db: old conversations start at compaction_count 0', () => {
    seedPre027()
    const db = getChatDatabase(PROJECT)
    const row = db.prepare('SELECT compaction_count FROM conversations WHERE id = ?').get('old')
    expect({ ...(row as object) }).toEqual({ compaction_count: 0 })
    const indexes = (
      db.prepare('PRAGMA index_list(chat_compaction_checkpoints)').all() as Array<{ name: string }>
    ).map((i) => i.name)
    expect(indexes).toContain('idx_compaction_checkpoints_conv')
    expect(incrementCompactionCount(PROJECT, 'old')).toBe(1)
  })
})

describe('compaction checkpoints', () => {
  it('round-trips a checkpoint and returns the newest as the latest', () => {
    createConversation(PROJECT, { id: 'c1', title: 'Long chat' })
    expect(getLatestCompactionCheckpoint(PROJECT, 'c1')).toBeNull()

    const first = insertCompactionCheckpoint(PROJECT, {
      conversationId: 'c1',
      upToMessageId: 'm10',
      summary: 'Goal: ship WS62',
      preTokens: 142_000,
      postTokens: 29_000,
      model: 'gemma4:latest'
    })
    expect(first).toMatchObject({
      conversationId: 'c1',
      upToMessageId: 'm10',
      summary: 'Goal: ship WS62',
      trigger: 'auto',
      preTokens: 142_000,
      postTokens: 29_000,
      model: 'gemma4:latest'
    })
    expect(getLatestCompactionCheckpoint(PROJECT, 'c1')).toEqual(first)

    const second = insertCompactionCheckpoint(PROJECT, {
      conversationId: 'c1',
      upToMessageId: 'm20',
      summary: 'Later',
      trigger: 'manual'
    })
    const latest = getLatestCompactionCheckpoint(PROJECT, 'c1')
    expect(latest).toEqual(second)
    expect(latest).toMatchObject({
      trigger: 'manual',
      preTokens: null,
      postTokens: null,
      model: null
    })
  })

  it('updates a summary in place and survives a reload', () => {
    createConversation(PROJECT, { id: 'c1', title: 'Long chat' })
    const cp = insertCompactionCheckpoint(PROJECT, {
      conversationId: 'c1',
      upToMessageId: 'm10',
      summary: 'missing a detail'
    })
    const updated = updateCompactionCheckpoint(PROJECT, cp.id, { summary: 'with the detail' })
    expect(updated).toMatchObject({ id: cp.id, summary: 'with the detail', upToMessageId: 'm10' })
    expect(updated!.updatedAt).toBeGreaterThanOrEqual(cp.updatedAt)

    closeAllChatDatabases()
    expect(getLatestCompactionCheckpoint(PROJECT, 'c1')?.summary).toBe('with the detail')
    expect(updateCompactionCheckpoint(PROJECT, 'gone', { summary: 'x' })).toBeNull()
  })

  it('counts compactions per conversation', () => {
    createConversation(PROJECT, { id: 'c1', title: 'a' })
    createConversation(PROJECT, { id: 'c2', title: 'b' })
    expect(incrementCompactionCount(PROJECT, 'c1')).toBe(1)
    expect(incrementCompactionCount(PROJECT, 'c1')).toBe(2)
    expect(incrementCompactionCount(PROJECT, 'c2')).toBe(1)
    expect(incrementCompactionCount(PROJECT, 'missing')).toBe(0)
  })

  it('drops checkpoints with their conversation', () => {
    createConversation(PROJECT, { id: 'c1', title: 'a' })
    insertCompactionCheckpoint(PROJECT, { conversationId: 'c1', upToMessageId: 'm1', summary: 's' })
    deleteConversation(PROJECT, 'c1')
    const count = getChatDatabase(PROJECT)
      .prepare('SELECT COUNT(*) AS n FROM chat_compaction_checkpoints')
      .get() as { n: number }
    expect(count.n).toBe(0)
  })

  it('moves checkpoints with the conversation into another project', () => {
    createConversation(PROJECT, { id: 'c1', title: 'a' })
    const cp = insertCompactionCheckpoint(PROJECT, {
      conversationId: 'c1',
      upToMessageId: 'm1',
      summary: 's'
    })
    expect(adoptConversations(PROJECT, OTHER_PROJECT, ['c1'])).toEqual(['c1'])
    expect(getLatestCompactionCheckpoint(OTHER_PROJECT, 'c1')).toEqual(cp)
    expect(getLatestCompactionCheckpoint(PROJECT, 'c1')).toBeNull()
  })
})
