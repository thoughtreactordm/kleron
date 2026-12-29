// @vitest-environment node
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The welcome chat moves into the project opened next: its conversation row,
// messages, parts and runs leave the scratch db for the project's, all at once.

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() } }))

import { moveConversationRows } from '../ChatDatabase'
import { runMigrations } from '../migrations/MigrationRunner'

// better-sqlite3 is built for Electron's ABI, so the dbs run on node:sqlite,
// with the one better-sqlite3 method the migration runner uses.
function openDb(file: string): DatabaseSync {
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON')
  const withTransaction = Object.assign(db, {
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
  })
  vi.spyOn(console, 'log').mockImplementation(() => {})
  runMigrations(withTransaction as unknown as Parameters<typeof runMigrations>[0])
  return db
}

function seed(db: DatabaseSync, id: string): void {
  db.prepare(
    `INSERT INTO conversations (id, title, createdAt, updatedAt, messageCount)
     VALUES (?, 'welcome', 1, 2, 2)`
  ).run(id)
  for (const [n, content] of ['hello', 'hi there'].entries()) {
    db.prepare(
      `INSERT INTO messages (id, conversationId, role, content, timestamp, sortOrder)
       VALUES (?, ?, 'user', ?, 't', ?)`
    ).run(`${id}-m${n}`, id, content, n)
    db.prepare(
      `INSERT INTO message_parts (messageId, partIndex, type, data) VALUES (?, 0, 'text', '{}')`
    ).run(`${id}-m${n}`)
  }
  db.prepare(
    `INSERT INTO answer_versions (conversation_id, question_id, position, messages, session_ids)
     VALUES (?, ?, 1, '{}', '{}')`
  ).run(id, `${id}-m0`)
  db.prepare(
    `INSERT INTO agent_runs (conversation_id, model, agent_label, agent_icon, status, started_at, updated_at)
     VALUES (?, 'm', 'Claude', '', 'done', 1, 2)`
  ).run(id)
}

const count = (db: DatabaseSync, sql: string, ...params: string[]): number =>
  (db.prepare(sql).get(...params) as { n: number }).n

describe('moveConversationRows', () => {
  let dir: string
  let scratch: DatabaseSync
  let project: DatabaseSync
  let scratchFile: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'kleron-move-'))
    scratchFile = join(dir, 'scratch.db')
    scratch = openDb(scratchFile)
    project = openDb(join(dir, 'project.db'))
    // The project already has a part, so a copied part id would collide.
    seed(project, 'existing')
  })

  afterEach(() => {
    scratch.close()
    project.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('moves the row, messages, parts and runs, and removes them from scratch', () => {
    seed(scratch, 'w1')
    seed(scratch, 'old') // an older welcome thread that is not live

    expect(moveConversationRows(project, scratchFile, ['w1', 'missing'])).toEqual(['w1'])

    expect(count(project, 'SELECT COUNT(*) n FROM conversations WHERE id = ?', 'w1')).toBe(1)
    expect(count(project, 'SELECT COUNT(*) n FROM messages WHERE conversationId = ?', 'w1')).toBe(2)
    expect(
      count(
        project,
        `SELECT COUNT(*) n FROM message_parts WHERE messageId IN
           (SELECT id FROM messages WHERE conversationId = ?)`,
        'w1'
      )
    ).toBe(2)
    expect(
      count(project, 'SELECT COUNT(*) n FROM agent_runs WHERE conversation_id = ?', 'w1')
    ).toBe(1)
    expect(
      count(project, 'SELECT COUNT(*) n FROM answer_versions WHERE conversation_id = ?', 'w1')
    ).toBe(1)
    // Full-text search picks the moved messages up via the insert trigger.
    expect(
      count(project, `SELECT COUNT(*) n FROM messages_fts WHERE messages_fts MATCH 'hello'`)
    ).toBe(2)

    expect(count(scratch, 'SELECT COUNT(*) n FROM conversations WHERE id = ?', 'w1')).toBe(0)
    expect(count(scratch, 'SELECT COUNT(*) n FROM messages WHERE conversationId = ?', 'w1')).toBe(0)
    expect(
      count(scratch, 'SELECT COUNT(*) n FROM agent_runs WHERE conversation_id = ?', 'w1')
    ).toBe(0)
    // Only the live thread moves.
    expect(count(scratch, 'SELECT COUNT(*) n FROM conversations WHERE id = ?', 'old')).toBe(1)
  })

  it('moves nothing when any part of it fails', () => {
    seed(scratch, 'w1')
    // A message id the project already holds makes the messages insert fail
    // after the conversation row went in.
    scratch
      .prepare(
        `INSERT INTO messages (id, conversationId, role, content, timestamp, sortOrder)
         VALUES ('existing-m0', 'w1', 'user', 'clash', 't', 2)`
      )
      .run()

    expect(() => moveConversationRows(project, scratchFile, ['w1'])).toThrow()

    expect(count(project, 'SELECT COUNT(*) n FROM conversations WHERE id = ?', 'w1')).toBe(0)
    expect(count(scratch, 'SELECT COUNT(*) n FROM conversations WHERE id = ?', 'w1')).toBe(1)
    expect(count(scratch, 'SELECT COUNT(*) n FROM messages WHERE conversationId = ?', 'w1')).toBe(3)
  })

  it('leaves a conversation the project already has alone', () => {
    seed(scratch, 'dup')
    seed(project, 'dup')
    expect(moveConversationRows(project, scratchFile, ['dup'])).toEqual([])
    expect(count(scratch, 'SELECT COUNT(*) n FROM conversations WHERE id = ?', 'dup')).toBe(1)
    expect(count(project, 'SELECT COUNT(*) n FROM messages WHERE conversationId = ?', 'dup')).toBe(
      2
    )
  })
})
