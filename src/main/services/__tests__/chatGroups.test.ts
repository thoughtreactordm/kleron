// @vitest-environment node
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'

// Migration 025 & ChatDatabase chat groups (WS57-1).

const dir = mkdtempSync(join(tmpdir(), 'kleron-chat-groups-'))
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
  chatDbDir,
  closeAllChatDatabases,
  countGroupConversations,
  createConversation,
  createGroup,
  deleteGroup,
  findGroupByName,
  getAllConversations,
  getChatDatabase,
  getConversation,
  getConversationSummaries,
  getGroup,
  hashProjectPath,
  listGroups,
  reorderGroups,
  setConversationGroup,
  updateConversation,
  updateGroup
} from '../ChatDatabase'

const PROJECT = '/projects/chat-groups-test'
const SQL_DIR = join(__dirname, '..', 'migrations', 'sql')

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

function seedPre025(): void {
  const folder = chatDbDir(hashProjectPath(PROJECT))
  mkdirSync(folder, { recursive: true })
  const db = new DatabaseSync(join(folder, 'chat.db'))
  migrateBefore(db, '025')
  db.prepare(
    `INSERT INTO conversations (id, title, pinned, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)`
  ).run('legacy-1', 'Legacy Chat', 1, 100, 200)
  db.close()
}

afterEach(() => {
  closeAllChatDatabases()
  rmSync(join(dir, 'chat'), { recursive: true, force: true })
})

describe('migration 025 and ChatDatabase groups', () => {
  it('migrates an existing pre-025 DB cleanly with NULL group_id and index', () => {
    seedPre025()
    const db = getChatDatabase(PROJECT)

    const conv = getConversation(PROJECT, 'legacy-1')
    expect(conv).not.toBeNull()
    expect(conv?.pinned).toBe(true)
    expect(conv?.groupId).toBeNull()

    const indexes = db.prepare(`PRAGMA index_list(conversations)`).all() as Array<{ name: string }>
    expect(indexes.map((i) => i.name)).toContain('idx_conversations_group_id')
  })

  it('creates, lists, updates, reorders, and looks up groups', () => {
    const g1 = createGroup(PROJECT, { name: '  Backend  ' })
    const g2 = createGroup(PROJECT, {
      name: 'Frontend',
      iconKind: 'emoji',
      iconValue: '🎨',
      color: 'emerald'
    })

    expect(g1.name).toBe('Backend')
    expect(g1.iconKind).toBe('tabler')
    expect(g1.iconValue).toBe('i-tabler-folder')
    expect(g1.color).toBeNull()
    expect(g1.sortOrder).toBe(0)
    expect(g1.collapsed).toBe(false)

    expect(g2.sortOrder).toBe(1)
    expect(g2.iconKind).toBe('emoji')
    expect(g2.iconValue).toBe('🎨')
    expect(g2.color).toBe('emerald')

    expect(listGroups(PROJECT).map((g) => g.id)).toEqual([g1.id, g2.id])

    const updated = updateGroup(PROJECT, g1.id, {
      name: 'API',
      color: 'sky',
      collapsed: true
    })
    expect(updated.name).toBe('API')
    expect(updated.color).toBe('sky')
    expect(updated.collapsed).toBe(true)
    expect(getGroup(PROJECT, g1.id)?.collapsed).toBe(true)

    // Case-insensitive lookup for MCP self-grouping reuse
    expect(findGroupByName(PROJECT, 'api')?.id).toBe(g1.id)
    expect(findGroupByName(PROJECT, 'FRONTEND')?.id).toBe(g2.id)
    expect(findGroupByName(PROJECT, 'missing')).toBeNull()

    // Reorder reverses order
    reorderGroups(PROJECT, [g2.id, g1.id])
    expect(listGroups(PROJECT).map((g) => [g.id, g.sortOrder])).toEqual([
      [g2.id, 0],
      [g1.id, 1]
    ])
  })

  it('validates group name, iconKind, and color', () => {
    expect(() => createGroup(PROJECT, { name: '   ' })).toThrow(/empty/i)
    expect(() => createGroup(PROJECT, { name: 'Bad Color', color: 'neon-pink' })).toThrow(/color/i)
    expect(() =>
      createGroup(PROJECT, {
        name: 'Bad Icon',
        iconKind: 'svg' as unknown as 'tabler'
      })
    ).toThrow(/iconKind/i)
  })

  it('remaps legacy saved lucide chat group icons to Tabler equivalents', () => {
    const db = getChatDatabase(PROJECT)
    const now = Date.now()
    db.prepare(
      `INSERT INTO chat_groups (id, name, icon_kind, icon_value, color, sort_order, collapsed, created_at, updated_at)
       VALUES (?, ?, 'lucide', ?, NULL, 0, 0, ?, ?)`
    ).run('legacy-known', 'Known Legacy', 'i-lucide-bot', now, now)
    db.prepare(
      `INSERT INTO chat_groups (id, name, icon_kind, icon_value, color, sort_order, collapsed, created_at, updated_at)
       VALUES (?, ?, 'lucide', ?, NULL, 1, 0, ?, ?)`
    ).run('legacy-unknown', 'Unknown Legacy', 'i-lucide-nonexistent-xyz', now, now)

    const known = getGroup(PROJECT, 'legacy-known')
    expect(known?.iconKind).toBe('tabler')
    expect(known?.iconValue).toBe('i-tabler-robot')

    const unknown = getGroup(PROJECT, 'legacy-unknown')
    expect(unknown?.iconKind).toBe('tabler')
    expect(unknown?.iconValue).toBe('i-tabler-folder')
  })

  it('deletes a group via ON DELETE SET NULL without deleting its conversations', () => {
    const group = createGroup(PROJECT, { name: 'Release' })
    createConversation(PROJECT, { id: 'c1', title: 'One', groupId: group.id })
    createConversation(PROJECT, { id: 'c2', title: 'Two' })
    setConversationGroup(PROJECT, 'c2', group.id)

    expect(countGroupConversations(PROJECT)).toEqual({ [group.id]: 2 })

    deleteGroup(PROJECT, group.id)

    expect(getGroup(PROJECT, group.id)).toBeNull()
    expect(getConversation(PROJECT, 'c1')?.groupId).toBeNull()
    expect(getConversation(PROJECT, 'c2')?.groupId).toBeNull()
    expect(
      getAllConversations(PROJECT)
        .map((c) => c.id)
        .sort()
    ).toEqual(['c1', 'c2'])
    expect(countGroupConversations(PROJECT)).toEqual({})
  })

  it('rejects assigning a conversation to a nonexistent group via foreign key', () => {
    createConversation(PROJECT, { id: 'c1', title: 'Orphan' })
    expect(() => setConversationGroup(PROJECT, 'c1', 'nonexistent-group')).toThrow()
  })

  it('preserves pin-within-group and pin-within-ungrouped sorting', () => {
    const g1 = createGroup(PROJECT, { name: 'Group A' })
    const db = getChatDatabase(PROJECT)

    createConversation(PROJECT, { id: 'g-unpinned-new', title: 'G Unpinned New', groupId: g1.id })
    createConversation(PROJECT, {
      id: 'g-pinned-old',
      title: 'G Pinned Old',
      pinned: true,
      groupId: g1.id
    })
    createConversation(PROJECT, {
      id: 'g-pinned-new',
      title: 'G Pinned New',
      pinned: true,
      groupId: g1.id
    })
    createConversation(PROJECT, { id: 'u-unpinned-new', title: 'U Unpinned New' })
    createConversation(PROJECT, { id: 'u-pinned-old', title: 'U Pinned Old', pinned: true })

    // Deterministic updatedAt timestamps
    const setTs = db.prepare('UPDATE conversations SET updatedAt = ? WHERE id = ?')
    setTs.run(100, 'g-pinned-old')
    setTs.run(300, 'g-pinned-new')
    setTs.run(500, 'g-unpinned-new')
    setTs.run(200, 'u-pinned-old')
    setTs.run(600, 'u-unpinned-new')

    // Ensure moving a chat into a group doesn't lose its pinned flag
    updateConversation(PROJECT, 'u-pinned-old', { title: 'U Pinned Old Renamed' })
    setTs.run(200, 'u-pinned-old')

    const summaries = getConversationSummaries(PROJECT)
    const inGroup = summaries.filter((c) => c.groupId === g1.id).map((c) => c.id)
    const ungrouped = summaries.filter((c) => c.groupId === null).map((c) => c.id)

    expect(inGroup).toEqual(['g-pinned-new', 'g-pinned-old', 'g-unpinned-new'])
    expect(ungrouped).toEqual(['u-pinned-old', 'u-unpinned-new'])
  })
})
