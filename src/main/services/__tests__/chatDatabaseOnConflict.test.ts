// @vitest-environment node
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// A streamed reply is written twice on purpose (spec-kleron-remote R1-10): main
// writes the row when the turn ends, and a renderer that is watching the same
// stream writes its own richer bubble under the turn's derived id. `onConflict`
// is how those two agree on one row instead of colliding or doubling.

const dir = mkdtempSync(join(tmpdir(), 'kleron-onconflict-'))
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
  closeAllChatDatabases,
  createMessage,
  getChatDatabase,
  getMessagesByConversation,
  nextMessageSortOrder
} from '../ChatDatabase'

const PROJECT = 'C:/projects/on-conflict'
const CONV = 'conv-1'

function summary(): { messageCount: number; lastMessagePreview: string | null } {
  return getChatDatabase(PROJECT)
    .prepare('SELECT messageCount, lastMessagePreview FROM conversations WHERE id = ?')
    .get(CONV) as { messageCount: number; lastMessagePreview: string | null }
}

describe('createMessage onConflict', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    getChatDatabase(PROJECT)
      .prepare(
        `INSERT INTO conversations (id, title, createdAt, updatedAt, messageCount)
         VALUES (?, 'chat', 1, 1, 0)`
      )
      .run(CONV)
    createMessage(PROJECT, CONV, {
      id: 'u1',
      role: 'user',
      content: 'question',
      timestamp: 't0',
      sortOrder: 0
    })
    // Main's row: the answer's text, no tool parts.
    createMessage(PROJECT, CONV, {
      id: 'reply-stream:conv-1-5',
      role: 'agent',
      content: 'an answer',
      timestamp: 't1',
      terminalId: 'stream:conv-1',
      sortOrder: nextMessageSortOrder(PROJECT, CONV),
      parts: [{ type: 'text', text: 'an answer' }],
      onConflict: 'ignore'
    })
  })

  afterEach(() => {
    closeAllChatDatabases()
    rmSync(join(dir, 'chat'), { recursive: true, force: true })
  })

  it("appends main's row after the question it answers", () => {
    expect(getMessagesByConversation(PROJECT, CONV).map((m) => [m.id, m.sortOrder])).toEqual([
      ['u1', 0],
      ['reply-stream:conv-1-5', 1]
    ])
    expect(summary()).toEqual({ messageCount: 2, lastMessagePreview: 'an answer' })
  })

  it('ignore leaves a row that is already there, and counts nothing twice', () => {
    createMessage(PROJECT, CONV, {
      id: 'reply-stream:conv-1-5',
      role: 'agent',
      content: 'a second go at it',
      timestamp: 't2',
      sortOrder: 99,
      parts: [{ type: 'text', text: 'a second go at it' }],
      onConflict: 'ignore'
    })

    const rows = getMessagesByConversation(PROJECT, CONV)
    expect(rows).toHaveLength(2)
    expect(rows[1].content).toBe('an answer')
    expect(summary().messageCount).toBe(2)
  })

  it("replace swaps the row's content and parts and keeps its place", () => {
    const written = createMessage(PROJECT, CONV, {
      id: 'reply-stream:conv-1-5',
      role: 'agent',
      content: 'an answer',
      timestamp: 't2',
      terminalId: 'stream:conv-1',
      agentLabel: 'Opus 5.5',
      // The desk's own index for the row, which must not move it.
      sortOrder: 404,
      parts: [
        { type: 'text', text: 'an answer' },
        { type: 'tool-use', toolName: 'Read', summary: 'Read file' }
      ],
      onConflict: 'replace'
    })

    const rows = getMessagesByConversation(PROJECT, CONV)
    expect(rows).toHaveLength(2)
    expect(rows[1].sortOrder).toBe(1)
    expect(written.sortOrder).toBe(1)
    expect(rows[1].agentLabel).toBe('Opus 5.5')
    expect(rows[1].parts.map((p) => p.type)).toEqual(['text', 'tool-use'])
    // One row, counted once, and the thread's preview still reads as the answer.
    expect(summary()).toEqual({ messageCount: 2, lastMessagePreview: 'an answer' })
  })

  it('replace on a row that is not there inserts it, and counts it once', () => {
    createMessage(PROJECT, CONV, {
      id: 'reply-stream:conv-1-9',
      role: 'agent',
      content: 'a later answer',
      timestamp: 't3',
      sortOrder: nextMessageSortOrder(PROJECT, CONV),
      parts: [{ type: 'text', text: 'a later answer' }],
      onConflict: 'replace'
    })

    expect(getMessagesByConversation(PROJECT, CONV)).toHaveLength(3)
    expect(summary()).toEqual({ messageCount: 3, lastMessagePreview: 'a later answer' })
  })

  it('without onConflict a collision still throws, as every other write wants', () => {
    expect(() =>
      createMessage(PROJECT, CONV, {
        id: 'u1',
        role: 'user',
        content: 'asked again',
        timestamp: 't4',
        sortOrder: 3
      })
    ).toThrow()
  })

  it('nextMessageSortOrder starts an empty thread at 0', () => {
    getChatDatabase(PROJECT)
      .prepare(
        `INSERT INTO conversations (id, title, createdAt, updatedAt, messageCount)
         VALUES ('conv-empty', 'empty', 1, 1, 0)`
      )
      .run()

    expect(nextMessageSortOrder(PROJECT, 'conv-empty')).toBe(0)
  })
})
