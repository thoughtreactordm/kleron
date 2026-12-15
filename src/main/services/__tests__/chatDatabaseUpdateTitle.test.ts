// @vitest-environment node
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const dir = mkdtempSync(join(tmpdir(), 'kleron-update-title-'))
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
        const sp = `sp_${++this.depth}`
        this.db.exec(`SAVEPOINT ${sp}`)
        try {
          fn()
          this.db.exec(`RELEASE SAVEPOINT ${sp}`)
        } catch (err) {
          this.db.exec(`ROLLBACK TO SAVEPOINT ${sp}`)
          this.db.exec(`RELEASE SAVEPOINT ${sp}`)
          throw err
        } finally {
          this.depth--
        }
      }
    }
    close(): void {
      this.db.close()
    }
  }
  return {
    ...actual,
    createRequire: () => (id: string) => (id === 'better-sqlite3' ? BetterSqliteShim : undefined)
  }
})

import {
  closeAllChatDatabases,
  createConversation,
  getConversation,
  updateConversation
} from '../ChatDatabase'

const PROJECT = '/tmp/kleron-update-title-proj'

describe('ChatDatabase.updateConversation onlyIfNotManual guard', () => {
  beforeEach(() => {
    closeAllChatDatabases()
  })

  afterEach(() => {
    closeAllChatDatabases()
    rmSync(dir, { recursive: true, force: true })
  })

  it('allows auto-title when titleManuallySet is false, blocks it after manual rename', () => {
    createConversation(PROJECT, { id: 'c-1', title: 'New Chat', agentIcon: 'claude' })

    // Auto-title succeeds while titleManuallySet is 0
    updateConversation(PROJECT, 'c-1', { title: 'Auto title 1', onlyIfNotManual: true })
    expect(getConversation(PROJECT, 'c-1')?.title).toBe('Auto title 1')
    expect(getConversation(PROJECT, 'c-1')?.titleManuallySet).toBe(false)

    // User manually renames the chat
    updateConversation(PROJECT, 'c-1', { title: 'User custom name', titleManuallySet: true })
    expect(getConversation(PROJECT, 'c-1')?.title).toBe('User custom name')
    expect(getConversation(PROJECT, 'c-1')?.titleManuallySet).toBe(true)

    // Late/in-flight auto-title write is ignored by SQLite
    updateConversation(PROJECT, 'c-1', { title: 'Late auto title', onlyIfNotManual: true })
    expect(getConversation(PROJECT, 'c-1')?.title).toBe('User custom name')
    expect(getConversation(PROJECT, 'c-1')?.titleManuallySet).toBe(true)

    // Subsequent explicit manual rename still succeeds
    updateConversation(PROJECT, 'c-1', { title: 'User renamed again', titleManuallySet: true })
    expect(getConversation(PROJECT, 'c-1')?.title).toBe('User renamed again')
  })
})
