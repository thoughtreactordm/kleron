// @vitest-environment node
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STOP_MARKER_TOKEN } from '../../../shared/chatStopMarker'

// A stop marker row is never counted in a conversation's messageCount, so
// deleting one (Retry over a stopped reply) must not take a real message off.

const dir = mkdtempSync(join(tmpdir(), 'kleron-delete-msg-'))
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
  compactConversationMessages,
  createMessage,
  deleteMessage,
  getChatDatabase,
  getMessagesByConversation
} from '../ChatDatabase'

const PROJECT = 'C:/projects/delete-message'
const CONV = 'conv-1'

function add(
  id: string,
  role: 'user' | 'agent' | 'system',
  content: string,
  sortOrder: number
): void {
  createMessage(PROJECT, CONV, { id, role, content, timestamp: 't', sortOrder })
}

function summary(): { messageCount: number; lastMessagePreview: string | null } {
  return getChatDatabase(PROJECT)
    .prepare('SELECT messageCount, lastMessagePreview FROM conversations WHERE id = ?')
    .get(CONV) as { messageCount: number; lastMessagePreview: string | null }
}

describe('deleteMessage summary maintenance', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    getChatDatabase(PROJECT)
      .prepare(
        `INSERT INTO conversations (id, title, createdAt, updatedAt, messageCount)
         VALUES (?, 'chat', 1, 1, 0)`
      )
      .run(CONV)
    add('u1', 'user', 'question', 0)
    add('a1', 'agent', 'half an answ', 1)
    add('m1', 'system', STOP_MARKER_TOKEN.stopped, 2)
  })

  afterEach(() => {
    closeAllChatDatabases()
    rmSync(join(dir, 'chat'), { recursive: true, force: true })
  })

  it('counts the two messages and not the marker', () => {
    expect(summary().messageCount).toBe(2)
  })

  it('deleting a stop marker leaves messageCount alone', () => {
    deleteMessage(PROJECT, 'm1')

    expect(summary()).toEqual({ messageCount: 2, lastMessagePreview: 'half an answ' })
  })

  it('deleting a real message still takes one off', () => {
    deleteMessage(PROJECT, 'a1')

    expect(summary()).toEqual({ messageCount: 1, lastMessagePreview: 'question' })
  })

  it('removing a whole stopped turn leaves nothing counted', () => {
    deleteMessage(PROJECT, 'm1')
    deleteMessage(PROJECT, 'a1')
    deleteMessage(PROJECT, 'u1')

    expect(summary()).toEqual({ messageCount: 0, lastMessagePreview: null })
  })
})

// A Familiar's thread folds its older talk into a summary (spec-familiar-squad R25).
describe('compactConversationMessages', () => {
  beforeEach(() => {
    getChatDatabase(PROJECT)
      .prepare(
        `INSERT INTO conversations (id, title, createdAt, updatedAt, messageCount)
         VALUES (?, 'thread', 1, 1, 0)`
      )
      .run(CONV)
    add('u1', 'user', 'first ask', 0)
    add('a1', 'agent', 'first answer', 1)
    add('j1', 'system', 'Vivi started: X', 2)
    add('u2', 'user', 'second ask', 3)
    add('a2', 'agent', 'second answer', 4)
  })

  afterEach(() => {
    closeAllChatDatabases()
    rmSync(join(dir, 'chat'), { recursive: true, force: true })
  })

  it('puts the summary where the folded talk began and renumbers the rest', () => {
    compactConversationMessages(PROJECT, CONV, ['u1', 'a1'], {
      id: 's1',
      role: 'agent',
      content: 'summary',
      timestamp: 't'
    })

    const rows = getMessagesByConversation(PROJECT, CONV)
    expect(rows.map((m) => [m.id, m.sortOrder])).toEqual([
      ['s1', 0],
      ['j1', 1],
      ['u2', 2],
      ['a2', 3]
    ])
    expect(summary()).toEqual({ messageCount: 4, lastMessagePreview: 'second answer' })
  })

  it('leaves the thread as it was when a step fails part-way', () => {
    // The summary reuses a live message's id, so its insert fails after the folds.
    expect(() =>
      compactConversationMessages(PROJECT, CONV, ['u1', 'a1'], {
        id: 'u2',
        role: 'agent',
        content: 'summary',
        timestamp: 't'
      })
    ).toThrow()

    const rows = getMessagesByConversation(PROJECT, CONV)
    expect(rows.map((m) => [m.id, m.sortOrder])).toEqual([
      ['u1', 0],
      ['a1', 1],
      ['j1', 2],
      ['u2', 3],
      ['a2', 4]
    ])
    expect(summary()).toEqual({ messageCount: 5, lastMessagePreview: 'second answer' })
  })

  it('does nothing when none of the ids are in the conversation', () => {
    compactConversationMessages(PROJECT, CONV, ['nope'], {
      id: 's1',
      role: 'agent',
      content: 'summary',
      timestamp: 't'
    })

    expect(getMessagesByConversation(PROJECT, CONV).map((m) => m.id)).toEqual([
      'u1',
      'a1',
      'j1',
      'u2',
      'a2'
    ])
  })
})
