// @vitest-environment node
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'

// Migration 026: spin-off provenance (WS65-1).

const dir = mkdtempSync(join(tmpdir(), 'kleron-spin-off-provenance-'))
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

import type { ChatSpinOffSource } from '../../../shared/chatDb'
import {
  adoptConversations,
  closeAllChatDatabases,
  createConversation,
  deleteConversation,
  getChatDatabase,
  getConversation,
  getConversationSummaries,
  updateConversation
} from '../ChatDatabase'

const PROJECT = '/projects/ws65-spin-off-provenance'
const OTHER_PROJECT = '/projects/ws65-other-project'

afterEach(() => {
  closeAllChatDatabases()
  rmSync(join(dir, 'chat'), { recursive: true, force: true })
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('migration 026: spin-off provenance (WS65-1)', () => {
  it('adds provenance columns and index to conversations, with no Fresh leftovers', () => {
    const db = getChatDatabase(PROJECT)
    const groupCols = (
      db.prepare('PRAGMA table_info(chat_groups)').all() as Array<{ name: string }>
    ).map((c) => c.name)
    expect(groupCols).not.toContain('kind')

    const convCols = (
      db.prepare('PRAGMA table_info(conversations)').all() as Array<{ name: string }>
    ).map((c) => c.name)
    expect(convCols).toEqual(expect.arrayContaining(['handoff_from_id', 'spin_off_source']))
    expect(convCols).not.toContain('is_fresh_burst')

    const indexes = (
      db.prepare('PRAGMA index_list(conversations)').all() as Array<{ name: string }>
    ).map((i) => i.name)
    expect(indexes).toContain('idx_conversations_handoff_from_id')
  })

  it('persists handoffFromId and ChatSpinOffSource across DB reload', () => {
    const parent = createConversation(PROJECT, {
      id: 'parent-1',
      title: 'Quick SQLite question'
    })
    expect(parent.handoffFromId).toBeNull()
    expect(parent.spinOffSource).toBeNull()

    const spinOffSource: ChatSpinOffSource = {
      sourceConversationId: parent.id,
      sourceMessageId: 'msg-42',
      elementKind: 'tool-result',
      excerpt: 'Error: SQLITE_BUSY database is locked',
      label: 'Bash'
    }

    const child = createConversation(PROJECT, {
      id: 'spinoff-1',
      title: 'Investigate SQLITE_BUSY',
      spinOffSource
    })
    // Auto-populated from spinOffSource.sourceConversationId via WS62's handoff_from_id FK.
    expect(child.handoffFromId).toBe(parent.id)
    expect(child.spinOffSource).toEqual(spinOffSource)

    // Close and reopen to simulate reload.
    closeAllChatDatabases()

    const reloadedParent = getConversation(PROJECT, 'parent-1')
    expect(reloadedParent?.handoffFromId).toBeNull()

    const reloadedChild = getConversation(PROJECT, 'spinoff-1')
    expect(reloadedChild?.handoffFromId).toBe('parent-1')
    expect(reloadedChild?.spinOffSource).toEqual(spinOffSource)

    const summaries = getConversationSummaries(PROJECT)
    const childSummary = summaries.find((s) => s.id === 'spinoff-1')
    expect(childSummary?.handoffFromId).toBe('parent-1')
    expect(childSummary?.spinOffSource).toEqual(spinOffSource)
  })

  it('clears handoffFromId via ON DELETE SET NULL when the parent is deleted', () => {
    createConversation(PROJECT, { id: 'parent-del', title: 'Parent' })

    const source: ChatSpinOffSource = {
      sourceConversationId: 'parent-del',
      sourceMessageId: 'msg-1',
      elementKind: 'assistant-block',
      excerpt: 'Why did the build fail?'
    }
    createConversation(PROJECT, {
      id: 'child-spinoff',
      title: 'Follow-up',
      spinOffSource: source
    })
    expect(getConversation(PROJECT, 'child-spinoff')?.handoffFromId).toBe('parent-del')

    // Deleting the parent nulls handoff_from_id without deleting the child or losing spinOffSource.
    deleteConversation(PROJECT, 'parent-del')
    const survivingChild = getConversation(PROJECT, 'child-spinoff')
    expect(survivingChild).not.toBeNull()
    expect(survivingChild?.handoffFromId).toBeNull()
    expect(survivingChild?.spinOffSource).toEqual(source)
  })

  it('allows spin-off creation even if sourceConversationId is absent and survives cross-DB adopt', () => {
    const source: ChatSpinOffSource = {
      sourceConversationId: 'already-deleted-conv',
      sourceMessageId: 'msg-9',
      elementKind: 'code-block',
      excerpt: 'const x = 1',
      label: 'ts'
    }
    const orphanSpinOff = createConversation(PROJECT, {
      id: 'orphan-1',
      title: 'Orphan spin-off',
      spinOffSource: source
    })
    expect(orphanSpinOff.handoffFromId).toBeNull()
    expect(orphanSpinOff.spinOffSource).toEqual(source)

    // Also create a real parent + child pair and adopt ONLY the child into another project's DB.
    createConversation(PROJECT, { id: 'real-parent', title: 'Parent' })
    createConversation(PROJECT, {
      id: 'real-child',
      title: 'Child',
      spinOffSource: {
        sourceConversationId: 'real-parent',
        sourceMessageId: 'msg-2',
        elementKind: 'error',
        excerpt: 'boom'
      }
    })

    const moved = adoptConversations(PROJECT, OTHER_PROJECT, ['real-child'])
    expect(moved).toEqual(['real-child'])
    const movedRow = getConversation(OTHER_PROJECT, 'real-child')
    expect(movedRow?.handoffFromId).toBeNull()
    expect(movedRow?.spinOffSource?.elementKind).toBe('error')
  })

  it('clears spinOffSource on update and rejects invalid spin-off metadata', () => {
    const source: ChatSpinOffSource = {
      sourceConversationId: 'some-parent',
      sourceMessageId: 'msg-3',
      elementKind: 'error',
      excerpt: 'boom'
    }
    createConversation(PROJECT, { id: 'clearable', title: 'Clearable', spinOffSource: source })
    expect(getConversation(PROJECT, 'clearable')?.spinOffSource).toEqual(source)

    updateConversation(PROJECT, 'clearable', { spinOffSource: null })
    expect(getConversation(PROJECT, 'clearable')?.spinOffSource).toBeNull()

    // 'burst' was removed from the valid element kinds with the Fresh feature.
    const invalid = { ...source, elementKind: 'burst' } as unknown as ChatSpinOffSource
    expect(() =>
      createConversation(PROJECT, { id: 'bad-1', title: 'Bad', spinOffSource: invalid })
    ).toThrow(/Invalid chat spin-off source metadata/)
    expect(getConversation(PROJECT, 'bad-1')).toBeNull()
  })
})
