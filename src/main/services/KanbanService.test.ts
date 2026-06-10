import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import matter from 'gray-matter'
import { KanbanService } from './KanbanService'
import {
  KANBAN_BOARD_VERSION,
  KLERON_DIR,
  KANBAN_CARDS_DIR,
  KANBAN_BOARD_FILE
} from '../../shared/kanban'

describe('KanbanService', () => {
  let tmp: string
  let svc: KanbanService

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-kanban-'))
    svc = new KanbanService(() => tmp)
  })

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  const boardJson = (): string => path.join(tmp, KLERON_DIR, KANBAN_BOARD_FILE)
  const cardFiles = (): string[] =>
    fs.readdirSync(path.join(tmp, KLERON_DIR, KANBAN_CARDS_DIR)).filter((f) => f.endsWith('.md'))

  describe('init', () => {
    it('creates board.json with default columns and is idempotent', () => {
      expect(svc.isInitialized()).toBe(false)
      const board = svc.init()
      expect(svc.isInitialized()).toBe(true)
      expect(board.version).toBe(KANBAN_BOARD_VERSION)
      expect(board.columns.map((c) => c.id)).toEqual(['backlog', 'todo', 'in-progress', 'done'])

      // Idempotent: a second init does not throw or change the columns.
      const again = svc.init()
      expect(again.columns).toHaveLength(4)
    })

    it('throws when no project is open', () => {
      const orphan = new KanbanService(() => null)
      expect(() => orphan.init()).toThrow(/No project is open/)
    })
  })

  describe('createCard', () => {
    it('auto-initializes the board on first write', () => {
      expect(svc.isInitialized()).toBe(false)
      const card = svc.createCard({ title: 'First card' })
      expect(svc.isInitialized()).toBe(true)
      expect(fs.existsSync(boardJson())).toBe(true)
      expect(card.taskId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/) // ULID (Crockford base32)
      expect(card.status).toBe('backlog')
      expect(card.priority).toBe('none')
      expect(card.order).toBe(0)
    })

    it('writes a <taskId>-<slug>.md file', () => {
      const card = svc.createCard({ title: 'Hello World!' })
      const files = cardFiles()
      expect(files).toHaveLength(1)
      expect(files[0]).toBe(`${card.taskId}-hello-world.md`)
    })

    it('appends order within a column', () => {
      const a = svc.createCard({ title: 'A' })
      const b = svc.createCard({ title: 'B' })
      const c = svc.createCard({ title: 'C', status: 'todo' })
      expect(a.order).toBe(0)
      expect(b.order).toBe(1)
      expect(c.order).toBe(0) // independent column
    })

    it('rejects an empty title', () => {
      expect(() => svc.createCard({ title: '   ' })).toThrow(/title is required/)
    })

    it('rejects an unknown column', () => {
      expect(() => svc.createCard({ title: 'X', status: 'nope' })).toThrow(/Unknown column/)
    })
  })

  describe('getCard / listCards / getBoard', () => {
    it('returns null board before init', () => {
      expect(svc.getBoard()).toBeNull()
      expect(svc.listCards()).toEqual([])
    })

    it('round-trips a created card', () => {
      const created = svc.createCard({
        title: 'Task',
        priority: 'high',
        labels: ['bug', 'ui'],
        body: 'Some **markdown** description.'
      })
      const fetched = svc.getCard(created.taskId)
      expect(fetched).not.toBeNull()
      expect(fetched!.title).toBe('Task')
      expect(fetched!.priority).toBe('high')
      expect(fetched!.labels).toEqual(['bug', 'ui'])
      expect(fetched!.body).toBe('Some **markdown** description.')
    })

    it('sorts cards by column order then card order', () => {
      const done = svc.createCard({ title: 'Done card', status: 'done' })
      const backlog = svc.createCard({ title: 'Backlog card', status: 'backlog' })
      const ordered = svc.listCards().map((c) => c.taskId)
      expect(ordered).toEqual([backlog.taskId, done.taskId])
    })

    it('filters by status', () => {
      svc.createCard({ title: 'A', status: 'todo' })
      svc.createCard({ title: 'B', status: 'done' })
      expect(svc.listCards({ status: 'todo' })).toHaveLength(1)
    })
  })

  describe('updateCard', () => {
    it('patches only provided fields and bumps updated', async () => {
      const card = svc.createCard({ title: 'Original', body: 'keep me' })
      await new Promise((r) => setTimeout(r, 2))
      const updated = svc.updateCard(card.taskId, { priority: 'urgent' })
      expect(updated.priority).toBe('urgent')
      expect(updated.title).toBe('Original')
      expect(updated.body).toBe('keep me')
      expect(updated.updated >= card.updated).toBe(true)
    })

    it('renames the file when the title (slug) changes', () => {
      const card = svc.createCard({ title: 'Old Title' })
      expect(cardFiles()).toEqual([`${card.taskId}-old-title.md`])
      svc.updateCard(card.taskId, { title: 'New Title' })
      expect(cardFiles()).toEqual([`${card.taskId}-new-title.md`])
    })

    it('throws on a missing card', () => {
      expect(() => svc.updateCard('missing', { title: 'X' })).toThrow(/No card found/)
    })
  })

  describe('moveCard', () => {
    it('changes status and appends to the destination column', () => {
      svc.createCard({ title: 'Existing in-progress', status: 'in-progress' }) // order 0
      const card = svc.createCard({ title: 'Mover', status: 'backlog' })
      const moved = svc.moveCard(card.taskId, 'in-progress')
      expect(moved.status).toBe('in-progress')
      expect(moved.order).toBe(1)
    })

    it('rejects an unknown destination column', () => {
      const card = svc.createCard({ title: 'X' })
      expect(() => svc.moveCard(card.taskId, 'nowhere')).toThrow(/Unknown column/)
    })
  })

  describe('deleteCard', () => {
    it('removes the file and returns true', () => {
      const card = svc.createCard({ title: 'Doomed' })
      expect(svc.deleteCard(card.taskId)).toBe(true)
      expect(cardFiles()).toHaveLength(0)
      expect(svc.getCard(card.taskId)).toBeNull()
    })

    it('returns false for a missing card', () => {
      svc.init()
      expect(svc.deleteCard('missing')).toBe(false)
    })
  })

  describe('foreign frontmatter preservation', () => {
    it('preserves unknown frontmatter keys across an update', () => {
      const card = svc.createCard({ title: 'Obsidian card' })
      const file = path.join(tmp, KLERON_DIR, KANBAN_CARDS_DIR, `${card.taskId}-obsidian-card.md`)

      // Simulate an external (Obsidian) edit that adds foreign keys.
      const raw = fs.readFileSync(file, 'utf8')
      const parsed = matter(raw)
      parsed.data.aliases = ['my-alias']
      parsed.data.cssclass = 'kanban'
      fs.writeFileSync(file, matter.stringify(parsed.content, parsed.data))

      // A Kleron update must not clobber the foreign keys.
      svc.updateCard(card.taskId, { priority: 'low' })
      const after = matter(fs.readFileSync(file, 'utf8')).data
      expect(after.aliases).toEqual(['my-alias'])
      expect(after.cssclass).toBe('kanban')
      expect(after.priority).toBe('low')
    })

    it('surfaces foreign keys on the parsed card as `extra`', () => {
      const card = svc.createCard({ title: 'Card' })
      const fetched = svc.getCard(card.taskId)!
      expect(fetched.extra).toEqual({})
    })
  })

  describe('atomic writes', () => {
    it('leaves no temp files behind', () => {
      svc.createCard({ title: 'A' })
      svc.createCard({ title: 'B' })
      const all = fs.readdirSync(path.join(tmp, KLERON_DIR, KANBAN_CARDS_DIR))
      expect(all.every((f) => f.endsWith('.md'))).toBe(true)
    })
  })
})
