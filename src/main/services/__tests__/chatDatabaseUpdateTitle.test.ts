// @vitest-environment node
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
  createGroup,
  getConversation,
  pruneConversations,
  setConversationGroup,
  updateConversation
} from '../ChatDatabase'

const PROJECT = '/tmp/kleron-update-title-proj'

describe('ChatDatabase.updateConversation onlyIfNotManual guard', () => {
  beforeEach(() => {
    closeAllChatDatabases()
  })

  afterEach(() => {
    closeAllChatDatabases()
  })

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('keeps where the chat last ran, and has none until a session starts', () => {
    createConversation(PROJECT, { id: 'c-place', title: 'New Chat' })
    expect(getConversation(PROJECT, 'c-place')?.placement).toBeNull()

    const placement = { cwd: '/proj', reason: 'fafo' as const, at: 5 }
    updateConversation(PROJECT, 'c-place', { placement })
    updateConversation(PROJECT, 'c-place', { title: 'Renamed' })
    expect(getConversation(PROJECT, 'c-place')?.placement).toEqual(placement)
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

  it('exempts grouped conversations from pruneConversations alongside pinned ones', () => {
    const pruneProj = '/tmp/kleron-prune-proj'
    vi.useFakeTimers()
    try {
      vi.setSystemTime(1_700_000_000_000)
      const grp = createGroup(pruneProj, { name: 'Keep' })
      createConversation(pruneProj, {
        id: 'c-grouped-old',
        title: 'Old Grouped',
        agentIcon: 'claude'
      })
      setConversationGroup(pruneProj, 'c-grouped-old', grp.id)
      createConversation(pruneProj, {
        id: 'c-pinned-old',
        title: 'Old Pinned',
        agentIcon: 'claude'
      })
      updateConversation(pruneProj, 'c-pinned-old', { pinned: true })

      vi.setSystemTime(1_700_000_010_000)
      createConversation(pruneProj, { id: 'c-free-1', title: 'Free 1', agentIcon: 'claude' })
      vi.setSystemTime(1_700_000_020_000)
      createConversation(pruneProj, { id: 'c-free-2', title: 'Free 2', agentIcon: 'claude' })

      const pruned = pruneConversations(pruneProj, 1)
      expect(pruned).toBe(1)
      expect(getConversation(pruneProj, 'c-grouped-old')).not.toBeNull()
      expect(getConversation(pruneProj, 'c-pinned-old')).not.toBeNull()
      expect(getConversation(pruneProj, 'c-free-2')).not.toBeNull()
      expect(getConversation(pruneProj, 'c-free-1')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})
