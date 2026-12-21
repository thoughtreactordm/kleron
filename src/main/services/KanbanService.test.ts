import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { parse as parseFrontmatter, stringify as stringifyFrontmatter } from '../util/frontmatter'
import {
  KanbanService,
  recordBoardRecovery,
  registerDefaultBoardStorageResolver,
  registerReviewCheckoutRelease,
  releaseCheckoutOnReview
} from './KanbanService'
import { WorkstreamService } from './WorkstreamService'
import {
  KANBAN_BOARD_VERSION,
  KANBAN_LOCAL_GIT_ENTRIES,
  KLERON_DIR,
  KANBAN_CARDS_DIR,
  KANBAN_BOARD_FILE,
  TRIAGE_STATUS,
  type KanbanCard
} from '../../shared/kanban'
import { CHECKS_FILE } from '../../shared/checks'

const diag = vi.hoisted(() => ({
  records: [] as Array<{ level: string; tag: string; data?: Record<string, unknown> }>
}))
vi.mock('../diagnostics/record', () => ({
  recordDiagnostic: (r: { level: string; tag: string; data?: Record<string, unknown> }) => {
    diag.records.push(r)
    return true
  }
}))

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
  const writeBoard = (board: unknown): void => {
    fs.mkdirSync(path.dirname(boardJson()), { recursive: true })
    fs.writeFileSync(boardJson(), JSON.stringify(board, null, 2) + '\n')
  }
  const cardPath = (taskId: string, slug: string): string =>
    path.join(tmp, KLERON_DIR, KANBAN_CARDS_DIR, `${taskId}-${slug}.md`)

  describe('concurrent writes', () => {
    it('keeps both of two edits sent together to one card', async () => {
      const card = await svc.createCard({ title: 'Both edits' })

      const other = new KanbanService(() => tmp)
      await Promise.all([
        svc.updateCard(card.taskId, { labels: ['a'] }),
        other.updateCard(card.taskId, { priority: 'high' })
      ])
      expect(await svc.getCard(card.taskId)).toMatchObject({ labels: ['a'], priority: 'high' })
    })

    it('gives cards created together distinct orders and leaves no temp files', async () => {
      const made = await Promise.all(
        ['One', 'Two', 'Three'].map((title) => svc.createCard({ title, status: 'todo' }))
      )
      expect(new Set(made.map((c) => c.order)).size).toBe(3)
      const dir = path.join(tmp, KLERON_DIR, KANBAN_CARDS_DIR)
      expect(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([])
      expect(cardFiles()).toHaveLength(3)
    })
  })

  describe('init', () => {
    it('creates board.json with default columns and is idempotent', async () => {
      expect(await svc.isInitialized()).toBe(false)
      const board = await svc.init()
      expect(await svc.isInitialized()).toBe(true)
      expect(board.version).toBe(KANBAN_BOARD_VERSION)
      expect(board.columns.map((c) => c.id)).toEqual([
        'backlog',
        'todo',
        'agent-todo',
        'in-progress',
        'in-review',
        'done'
      ])

      const again = await svc.init()
      expect(again.columns).toHaveLength(6)
    })

    it('throws when no project is open', async () => {
      const orphan = new KanbanService(() => null)
      await expect(orphan.init()).rejects.toThrow(/No project is open/)
    })

    it('recovers board.json from cards and records the unparseable ones once', async () => {
      const good = await svc.createCard({ title: 'Survivor' })
      fs.rmSync(boardJson())
      fs.writeFileSync(cardPath('BAD-1', 'broken'), '---\ntitle: [unclosed\n---\nbody\n')
      diag.records.length = 0
      await svc.init()
      expect(fs.existsSync(boardJson())).toBe(true)
      const recovery = diag.records.filter((r) => r.tag === 'kanban:recovery')
      expect(recovery).toHaveLength(1)
      expect(recovery[0]).toMatchObject({
        level: 'warn',
        data: { pmRoot: tmp, persist: true, cardCount: 2, unparseableCount: 1 }
      })
      expect(recovery[0].data?.files).toEqual(['BAD-1-broken.md'])
      expect(JSON.stringify(recovery)).not.toContain(good.title)
    })
  })

  describe('createCard', () => {
    it('auto-initializes the board on first write', async () => {
      expect(await svc.isInitialized()).toBe(false)
      const card = await svc.createCard({ title: 'First card' })
      expect(await svc.isInitialized()).toBe(true)
      expect(fs.existsSync(boardJson())).toBe(true)
      expect(card.taskId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/) // ULID (Crockford base32)
      expect(card.status).toBe('backlog')
      expect(card.priority).toBe('none')
      expect(card.order).toBe(0)
    })

    it('writes a <taskId>-<slug>.md file', async () => {
      const card = await svc.createCard({ title: 'Hello World!' })
      const files = cardFiles()
      expect(files).toHaveLength(1)
      expect(files[0]).toBe(`${card.taskId}-hello-world.md`)
    })

    it('appends order within a column', async () => {
      const a = await svc.createCard({ title: 'A' })
      const b = await svc.createCard({ title: 'B' })
      const c = await svc.createCard({ title: 'C', status: 'todo' })
      expect(a.order).toBe(0)
      expect(b.order).toBe(1)
      expect(c.order).toBe(0) // independent column
    })

    it('rejects an empty title', async () => {
      await expect(svc.createCard({ title: '   ' })).rejects.toThrow(/title is required/)
    })

    it('rejects an unknown column', async () => {
      await expect(svc.createCard({ title: 'X', status: 'nope' })).rejects.toThrow(/Unknown column/)
    })
  })

  describe('getCard / listCards / getBoard', () => {
    it('returns null board before init', async () => {
      expect(await svc.getBoard()).toBeNull()
      expect(await svc.listCards()).toEqual([])
    })

    it('round-trips a created card', async () => {
      const created = await svc.createCard({
        title: 'Task',
        priority: 'high',
        labels: ['bug', 'ui'],
        body: 'Some **markdown** description.'
      })
      const fetched = await svc.getCard(created.taskId)
      expect(fetched).not.toBeNull()
      expect(fetched!.title).toBe('Task')
      expect(fetched!.priority).toBe('high')
      expect(fetched!.labels).toEqual(['bug', 'ui'])
      expect(fetched!.body).toBe('Some **markdown** description.')
    })

    it('sorts cards by column order then card order', async () => {
      const done = await svc.createCard({ title: 'Done card', status: 'done' })
      const backlog = await svc.createCard({ title: 'Backlog card', status: 'backlog' })
      const ordered = (await svc.listCards()).map((c) => c.taskId)
      expect(ordered).toEqual([backlog.taskId, done.taskId])
    })

    it('filters by status', async () => {
      await svc.createCard({ title: 'A', status: 'todo' })
      await svc.createCard({ title: 'B', status: 'done' })
      expect(await svc.listCards({ status: 'todo' })).toHaveLength(1)
    })
  })

  describe('checks.json in board snapshot (spec-kanban-v2 V11)', () => {
    const checksJson = (): string => path.join(tmp, KLERON_DIR, CHECKS_FILE)
    const writeChecks = (text: string): void => {
      fs.mkdirSync(path.dirname(checksJson()), { recursive: true })
      fs.writeFileSync(checksJson(), text)
    }

    it('reports missing checks without adding any column', async () => {
      await svc.init()
      expect((await svc.readBoard()).columns.map((c) => c.id)).not.toContain('verify')
      expect((await svc.getBoard())!.checks).toEqual({ status: 'missing' })
    })

    it('surfaces valid checks in the snapshot without adding a Verify column', async () => {
      await svc.init()
      writeChecks('{"version":1,"checks":[{"name":"lint","command":"npm run lint"}]}')
      expect((await svc.readBoard()).columns.map((c) => c.id)).not.toContain('verify')
      expect((await svc.getBoard())!.checks).toMatchObject({
        status: 'ok',
        checks: [{ name: 'lint' }]
      })
    })

    it('reports a malformed checks.json error in the snapshot', async () => {
      await svc.init()
      writeChecks('{ nope')
      expect((await svc.getBoard())!.checks).toMatchObject({ status: 'invalid' })
    })
  })

  describe('readBoard migration', () => {
    it('migrates a default v1 board to the canonical v5 columns', async () => {
      writeBoard({
        version: 1,
        columns: [
          { id: 'backlog', title: 'Backlog', order: 0 },
          { id: 'todo', title: 'To Do', order: 1 },
          { id: 'in-progress', title: 'In Progress', order: 2 },
          { id: 'done', title: 'Done', order: 3 }
        ]
      })

      const board = await svc.readBoard()

      expect(board.version).toBe(KANBAN_BOARD_VERSION)
      expect(board.columns.map((column) => column.id)).toEqual([
        'backlog',
        'todo',
        'agent-todo',
        'in-progress',
        'in-review',
        'done'
      ])
      expect(JSON.parse(fs.readFileSync(boardJson(), 'utf8')).version).toBe(KANBAN_BOARD_VERSION)
    })

    it('splices new columns into a customized v1 board without disturbing custom columns', async () => {
      writeBoard({
        version: 1,
        columns: [
          { id: 'backlog', title: 'Backlog', order: 0 },
          { id: 'icebox', title: 'Icebox', order: 1 },
          { id: 'todo', title: 'Ready', order: 2 },
          { id: 'in-progress', title: 'In Progress', order: 3 },
          { id: 'done', title: 'Done', order: 4 }
        ]
      })

      const board = await svc.readBoard()

      expect(board.columns.map((column) => column.id)).toEqual([
        'backlog',
        'icebox',
        'todo',
        'agent-todo',
        'in-progress',
        'in-review',
        'done'
      ])
      expect(board.columns.find((column) => column.id === 'todo')?.title).toBe('Ready')
      expect(board.columns.map((column) => column.order)).toEqual([0, 1, 2, 3, 4, 5, 6])
    })

    it('migrates a v4 board by dropping retired columns and re-homing stranded cards', async () => {
      writeBoard({
        version: 4,
        columns: [
          { id: 'backlog', title: 'Backlog', order: 0 },
          { id: 'blocked', title: 'Blocked', order: 1 },
          { id: 'agent-planning', title: 'Agent Planning', order: 2 },
          { id: 'todo', title: 'To Do', order: 3 },
          { id: 'agent-todo', title: 'Agent To Do', order: 4 },
          { id: 'in-progress', title: 'In Progress', order: 5 },
          { id: 'verify', title: 'Verify', order: 6 },
          { id: 'in-review', title: 'In Review', order: 7 },
          { id: 'done', title: 'Done', order: 8 }
        ]
      })
      const dir = path.join(tmp, KLERON_DIR, KANBAN_CARDS_DIR)
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(
        path.join(dir, '01BLOCKED-card.md'),
        stringifyFrontmatter('Stuck.', {
          taskId: '01BLOCKED',
          title: 'Stuck',
          status: 'blocked',
          order: 0,
          created: '2026-12-01T00:00:00.000Z',
          updated: '2026-12-01T00:00:00.000Z'
        })
      )
      fs.writeFileSync(
        path.join(dir, '01PLAN-card.md'),
        stringifyFrontmatter('', {
          taskId: '01PLAN',
          title: 'Plan',
          status: 'agent-planning',
          order: 0,
          created: '2026-12-01T00:00:00.000Z',
          updated: '2026-12-01T00:00:00.000Z'
        })
      )
      fs.writeFileSync(
        path.join(dir, '01VERIFY-card.md'),
        stringifyFrontmatter('', {
          taskId: '01VERIFY',
          title: 'Check',
          status: 'verify',
          order: 0,
          created: '2026-12-01T00:00:00.000Z',
          updated: '2026-12-01T00:00:00.000Z'
        })
      )

      const board = await svc.readBoard()
      expect(board.version).toBe(KANBAN_BOARD_VERSION)
      expect(board.columns.map((c) => c.id)).toEqual([
        'backlog',
        'todo',
        'agent-todo',
        'in-progress',
        'in-review',
        'done'
      ])
      expect(await svc.getCard('01BLOCKED')).toMatchObject({ status: 'todo', blocked: true })
      expect(await svc.getCard('01PLAN')).toMatchObject({ status: 'backlog' })
      expect(await svc.getCard('01VERIFY')).toMatchObject({ status: 'in-review' })

      const before = fs.readFileSync(boardJson(), 'utf8')
      await svc.readBoard()
      expect(fs.readFileSync(boardJson(), 'utf8')).toBe(before)
    })

    it('leaves a v5 board untouched', async () => {
      writeBoard({
        version: KANBAN_BOARD_VERSION,
        columns: [
          { id: 'todo', title: 'To Do', order: 0 },
          { id: 'in-progress', title: 'In Progress', order: 1 },
          { id: 'done', title: 'Done', order: 2 }
        ]
      })
      const before = fs.readFileSync(boardJson(), 'utf8')

      const board = await svc.readBoard()

      expect(board.columns.map((column) => column.id)).toEqual(['todo', 'in-progress', 'done'])
      expect(fs.readFileSync(boardJson(), 'utf8')).toBe(before)
    })

    it('parses a v1 spec card without rewriting its content while the board migrates', async () => {
      // Inline rather than read from a live `.kleron/board/*.md`, which gets renamed or archived as
      // work moves on.
      writeBoard({
        version: 1,
        columns: [
          { id: 'backlog', title: 'Backlog', order: 0 },
          { id: 'todo', title: 'To Do', order: 1 },
          { id: 'in-progress', title: 'In Progress', order: 2 },
          { id: 'done', title: 'Done', order: 3 }
        ]
      })

      const taskId = '01KTS46400KEA2CP5YD471WHJ5'
      const cardFile = cardPath(taskId, 'c1-kanban-schema-service-v1-v2-migration')
      fs.mkdirSync(path.dirname(cardFile), { recursive: true })
      fs.writeFileSync(
        cardFile,
        [
          '---',
          `taskId: ${taskId}`,
          'title: C1 — Kanban schema + service v1→v2 migration & triage round-trip',
          'status: done',
          'priority: high',
          'labels:',
          '  - phase-c',
          '  - backend',
          'order: 0',
          "created: '2026-06-10T19:17:26.863Z'",
          "updated: '2026-06-11T17:48:36.679Z'",
          'agent: openai/gpt-5.4',
          'effort: high',
          'branch: 0.9/c-kanban-panel',
          'dependsOn: []',
          'blocks:',
          '  - C2',
          '---',
          'Lay the data-model foundation for the Kanban Panel.',
          ''
        ].join('\n')
      )

      const before = fs.readFileSync(cardFile, 'utf8')
      const board = await svc.readBoard()
      const card = await svc.getCard(taskId)
      const after = fs.readFileSync(cardFile, 'utf8')

      expect(board.version).toBe(KANBAN_BOARD_VERSION)
      expect(card).not.toBeNull()
      expect(card?.title).toContain('C1')
      expect(after).toBe(before)
    })
  })

  describe('updateCard', () => {
    it('patches only provided fields and bumps updated', async () => {
      const card = await svc.createCard({ title: 'Original', body: 'keep me' })
      await new Promise((r) => setTimeout(r, 2))
      const updated = await svc.updateCard(card.taskId, { priority: 'urgent' })
      expect(updated.priority).toBe('urgent')
      expect(updated.title).toBe('Original')
      expect(updated.body).toBe('keep me')
      expect(updated.updated >= card.updated).toBe(true)
    })

    it('renames the file when the title (slug) changes', async () => {
      const card = await svc.createCard({ title: 'Old Title' })
      expect(cardFiles()).toEqual([`${card.taskId}-old-title.md`])
      await svc.updateCard(card.taskId, { title: 'New Title' })
      expect(cardFiles()).toEqual([`${card.taskId}-new-title.md`])
    })

    it('throws on a missing card', async () => {
      await expect(svc.updateCard('missing', { title: 'X' })).rejects.toThrow(/No card found/)
    })
  })

  describe('moveCard', () => {
    it('changes status and appends to the destination column', async () => {
      await svc.createCard({ title: 'Existing in-progress', status: 'in-progress' }) // order 0
      const card = await svc.createCard({ title: 'Mover', status: 'backlog' })
      const moved = await svc.moveCard(card.taskId, 'in-progress')
      expect(moved.status).toBe('in-progress')
      expect(moved.order).toBe(1)
    })

    it('rejects an unknown destination column', async () => {
      const card = await svc.createCard({ title: 'X' })
      await expect(svc.moveCard(card.taskId, 'nowhere')).rejects.toThrow(/Unknown column/)
    })
  })

  describe('deleteCard', () => {
    it('removes the file and returns true', async () => {
      const card = await svc.createCard({ title: 'Doomed' })
      expect(await svc.deleteCard(card.taskId)).toBe(true)
      expect(cardFiles()).toHaveLength(0)
      expect(await svc.getCard(card.taskId)).toBeNull()
    })

    it('returns false for a missing card', async () => {
      await svc.init()
      expect(await svc.deleteCard('missing')).toBe(false)
    })

    it('soft-deletes into .arch/ when archive is enabled', async () => {
      const card = await svc.createCard({ title: 'Keeper' })
      const archDir = path.join(tmp, KLERON_DIR, KANBAN_CARDS_DIR, '.arch')

      expect(await svc.deleteCard(card.taskId, { archive: true })).toBe(true)

      expect(cardFiles()).toHaveLength(0)
      expect(await svc.getCard(card.taskId)).toBeNull()

      expect(fs.readdirSync(archDir)).toEqual([`${card.taskId}-keeper.md`])
    })

    it('appends a timestamp suffix on an archive filename collision', async () => {
      const first = await svc.createCard({ title: 'Dup' })
      const archDir = path.join(tmp, KLERON_DIR, KANBAN_CARDS_DIR, '.arch')
      expect(await svc.deleteCard(first.taskId, { archive: true })).toBe(true)

      fs.writeFileSync(
        cardPath(first.taskId, 'dup'),
        stringifyFrontmatter('', { taskId: first.taskId })
      )
      expect(await svc.deleteCard(first.taskId, { archive: true })).toBe(true)

      const archived = fs.readdirSync(archDir)
      expect(archived).toHaveLength(2)
      expect(archived).toContain(`${first.taskId}-dup.md`)
      expect(archived.some((f) => f !== `${first.taskId}-dup.md`)).toBe(true)
    })
  })

  describe('foreign frontmatter preservation', () => {
    it('preserves unknown frontmatter keys across an update', async () => {
      const card = await svc.createCard({ title: 'Obsidian card' })
      const file = path.join(tmp, KLERON_DIR, KANBAN_CARDS_DIR, `${card.taskId}-obsidian-card.md`)

      const raw = fs.readFileSync(file, 'utf8')
      const parsed = parseFrontmatter(raw)
      parsed.data.aliases = ['my-alias']
      parsed.data.cssclass = 'kanban'
      fs.writeFileSync(file, stringifyFrontmatter(parsed.content, parsed.data))

      await svc.updateCard(card.taskId, { priority: 'low' })
      const after = parseFrontmatter(fs.readFileSync(file, 'utf8')).data
      expect(after.aliases).toEqual(['my-alias'])
      expect(after.cssclass).toBe('kanban')
      expect(after.priority).toBe('low')
    })

    it('surfaces foreign keys on the parsed card as `extra`', async () => {
      const card = await svc.createCard({ title: 'Card' })
      const fetched = (await svc.getCard(card.taskId))!
      expect(fetched.extra).toEqual({})
    })
  })

  describe('blocked flag frontmatter (spec-kanban-v2 V4)', () => {
    it('round-trips blocked and blockedReason through disk', async () => {
      const card = await svc.createCard({
        title: 'Blocked card',
        blocked: true,
        blockedReason: ' Waiting on API '
      })

      const fm = parseFrontmatter(
        fs.readFileSync(cardPath(card.taskId, 'blocked-card'), 'utf8')
      ).data
      expect(fm.blocked).toBe(true)
      expect(fm.blockedReason).toBe('Waiting on API')

      const fresh = new KanbanService(() => tmp)
      expect(await fresh.getCard(card.taskId)).toMatchObject({
        blocked: true,
        blockedReason: 'Waiting on API'
      })
      expect((await fresh.getCard(card.taskId))?.extra).toEqual({})
    })

    it('omits unset fields and clears blockedReason when unblocked', async () => {
      const card = await svc.createCard({
        title: 'Bare',
        blocked: true,
        blockedReason: 'Waiting'
      })
      await svc.updateCard(card.taskId, { blocked: false })
      const raw = fs.readFileSync(cardPath(card.taskId, 'bare'), 'utf8')
      expect(raw).not.toMatch(/blocked|blockedReason/)
      expect(await svc.getCard(card.taskId)).toMatchObject({
        blocked: undefined,
        blockedReason: undefined
      })
    })
  })

  describe('phase 1 metadata frontmatter (spec-kanban-v2 §4.2)', () => {
    it('round-trips wave, repo, branch, prUrl, and ticketKey without polluting extra', async () => {
      const card = await svc.createCard({
        title: 'Tracked card',
        wave: ' Wave 1 ',
        repo: ' api ',
        branch: ' feat/PROJ-124-paging ',
        prUrl: ' https://github.com/acme/api/pull/42 ',
        ticketKey: ' PROJ-124 '
      })

      expect(card).toMatchObject({
        wave: 'Wave 1',
        repo: 'api',
        branch: 'feat/PROJ-124-paging',
        prUrl: 'https://github.com/acme/api/pull/42',
        ticketKey: 'PROJ-124'
      })

      const fm = parseFrontmatter(
        fs.readFileSync(cardPath(card.taskId, 'tracked-card'), 'utf8')
      ).data
      expect(fm).toMatchObject({
        wave: 'Wave 1',
        repo: 'api',
        branch: 'feat/PROJ-124-paging',
        prUrl: 'https://github.com/acme/api/pull/42',
        ticketKey: 'PROJ-124'
      })

      const fresh = new KanbanService(() => tmp)
      const fetched = (await fresh.getCard(card.taskId))!
      expect(fetched).toMatchObject({
        wave: 'Wave 1',
        repo: 'api',
        branch: 'feat/PROJ-124-paging',
        prUrl: 'https://github.com/acme/api/pull/42',
        ticketKey: 'PROJ-124'
      })
      expect(fetched.extra).toEqual({})
    })

    it('omits blank values on write', async () => {
      const card = await svc.createCard({
        title: 'Blank meta',
        wave: '   ',
        repo: '',
        branch: '',
        prUrl: ' ',
        ticketKey: ''
      })

      const raw = fs.readFileSync(cardPath(card.taskId, 'blank-meta'), 'utf8')
      expect(raw).not.toMatch(/^(wave|repo|branch|prUrl|ticketKey):/m)
      expect(card.wave).toBeUndefined()
      expect(card.repo).toBeUndefined()
      expect(card.branch).toBeUndefined()
      expect(card.prUrl).toBeUndefined()
      expect(card.ticketKey).toBeUndefined()
    })

    it('updates and clears fields on empty string while preserving foreign keys in extra', async () => {
      const card = await svc.createCard({
        title: 'Mutable meta',
        wave: 'Wave 1',
        repo: 'web',
        branch: 'feat/old',
        prUrl: 'https://github.com/acme/web/pull/1',
        ticketKey: 'PROJ-10'
      })

      const file = cardPath(card.taskId, 'mutable-meta')
      const parsed = parseFrontmatter(fs.readFileSync(file, 'utf8'))
      parsed.data.customOwner = 'alice'
      fs.writeFileSync(file, stringifyFrontmatter(parsed.content, parsed.data))

      const patched = await svc.updateCard(card.taskId, {
        wave: 'Wave 2',
        branch: 'feat/new'
      })
      expect(patched).toMatchObject({
        wave: 'Wave 2',
        repo: 'web',
        branch: 'feat/new',
        prUrl: 'https://github.com/acme/web/pull/1',
        ticketKey: 'PROJ-10',
        extra: { customOwner: 'alice' }
      })

      const cleared = await svc.updateCard(card.taskId, {
        wave: '',
        repo: '',
        branch: '   ',
        prUrl: '',
        ticketKey: ''
      })
      expect(cleared.wave).toBeUndefined()
      expect(cleared.repo).toBeUndefined()
      expect(cleared.branch).toBeUndefined()
      expect(cleared.prUrl).toBeUndefined()
      expect(cleared.ticketKey).toBeUndefined()
      expect(cleared.extra).toEqual({ customOwner: 'alice' })

      const rawAfter = fs.readFileSync(file, 'utf8')
      expect(rawAfter).not.toMatch(/^(wave|repo|branch|prUrl|ticketKey):/m)
      const reread = (await new KanbanService(() => tmp).getCard(card.taskId))!
      expect(reread.extra).toEqual({ customOwner: 'alice' })
    })
  })

  describe('atomic writes', () => {
    it('leaves no temp files behind', async () => {
      await svc.createCard({ title: 'A' })
      await svc.createCard({ title: 'B' })
      const all = fs.readdirSync(path.join(tmp, KLERON_DIR, KANBAN_CARDS_DIR))
      expect(all.every((f) => f.endsWith('.md'))).toBe(true)
    })
  })

  describe('triage frontmatter', () => {
    it('round-trips triage cards with triageKind', async () => {
      const created = await svc.createCard({
        title: 'Investigate flaky test',
        status: TRIAGE_STATUS,
        triageKind: 'bug',
        body: 'Needs repro.'
      })

      const file = cardPath(created.taskId, 'investigate-flaky-test')
      const raw = fs.readFileSync(file, 'utf8')
      const parsed = parseFrontmatter(raw)
      const fetched = await svc.getCard(created.taskId)

      expect(parsed.data.status).toBe(TRIAGE_STATUS)
      expect(parsed.data.triageKind).toBe('bug')
      expect(fetched).not.toBeNull()
      expect(fetched?.status).toBe(TRIAGE_STATUS)
      expect(fetched?.triageKind).toBe('bug')
      expect(fetched?.body).toBe('Needs repro.')
    })

    it('omits triageKind when it is undefined', async () => {
      const created = await svc.createCard({
        title: 'Needs sorting',
        status: TRIAGE_STATUS
      })

      const file = cardPath(created.taskId, 'needs-sorting')
      const raw = fs.readFileSync(file, 'utf8')
      const parsed = parseFrontmatter(raw)

      expect(Object.hasOwn(parsed.data, 'triageKind')).toBe(false)
      expect(raw.includes('triageKind:')).toBe(false)
      expect((await svc.getCard(created.taskId))?.triageKind).toBeUndefined()
    })
  })

  describe('workstream frontmatter', () => {
    let wsSvc: WorkstreamService
    let kanban: KanbanService

    beforeEach(() => {
      wsSvc = new WorkstreamService(
        () => tmp,
        () => ({
          typeName: 'Workstream',
          typeInitial: 'W',
          numberingModel: 'integer',
          forceAssignment: false,
          allowProjectOverride: true
        })
      )
      kanban = new KanbanService(() => tmp, wsSvc)
      wsSvc.createWorkstream({ name: 'Auth', tag: 'W1' })
      wsSvc.createWorkstream({ name: 'Billing', tag: 'W2' })
    })

    it('allocates a workstreamId on create and round-trips the fields', async () => {
      const created = await kanban.createCard({
        title: 'Login form',
        workstream: 'W1',
        workstreamDependsOn: ['W2']
      })
      expect(created.workstream).toBe('W1')
      expect(created.workstreamId).toBe('W1-1')
      expect(created.workstreamDependsOn).toEqual(['W2'])

      const file = cardPath(created.taskId, 'login-form')
      const fm = parseFrontmatter(fs.readFileSync(file, 'utf8')).data
      expect(fm.workstream).toBe('W1')
      expect(fm.workstreamId).toBe('W1-1')
      expect(fm.workstreamDependsOn).toEqual(['W2'])

      const fetched = (await kanban.getCard(created.taskId))!
      expect(fetched.workstream).toBe('W1')
      expect(fetched.workstreamId).toBe('W1-1')
      expect(fetched.workstreamDependsOn).toEqual(['W2'])
    })

    it('omits the workstream fields when empty', async () => {
      const created = await kanban.createCard({ title: 'No stream' })
      const file = cardPath(created.taskId, 'no-stream')
      const raw = fs.readFileSync(file, 'utf8')
      expect(raw.includes('workstream:')).toBe(false)
      expect(raw.includes('workstreamId:')).toBe(false)
      expect(raw.includes('workstreamDependsOn:')).toBe(false)
      expect(created.workstream).toBeUndefined()
      expect(created.workstreamId).toBeUndefined()
      expect(created.workstreamDependsOn).toBeUndefined()
    })

    it('re-sequences the id on reassign and never reuses the source counter', async () => {
      const a = await kanban.createCard({ title: 'A', workstream: 'W1' }) // W1-1
      const b = await kanban.createCard({ title: 'B', workstream: 'W1' }) // W1-2
      expect(a.workstreamId).toBe('W1-1')
      expect(b.workstreamId).toBe('W1-2')

      const moved = await kanban.updateCard(a.taskId, { workstream: 'W2' })
      expect(moved.workstream).toBe('W2')
      expect(moved.workstreamId).toBe('W2-1')

      const c = await kanban.createCard({ title: 'C', workstream: 'W1' })
      expect(c.workstreamId).toBe('W1-3')
    })

    it('keeps the existing id when the workstream is unchanged', async () => {
      const card = await kanban.createCard({ title: 'A', workstream: 'W1' }) // W1-1
      const updated = await kanban.updateCard(card.taskId, {
        workstream: 'W1',
        priority: 'high'
      })
      expect(updated.workstreamId).toBe('W1-1')
      expect(updated.priority).toBe('high')
    })

    it('clears both fields when the workstream is removed', async () => {
      const card = await kanban.createCard({ title: 'A', workstream: 'W1' })
      const cleared = await kanban.updateCard(card.taskId, { workstream: '' })
      expect(cleared.workstream).toBeUndefined()
      expect(cleared.workstreamId).toBeUndefined()
    })
  })
})

describe('releaseCheckoutOnReview', () => {
  const card = (status: string): KanbanCard => ({ taskId: 'T1', status }) as KanbanCard

  it('releases the checkout only for an in-review card with a project', () => {
    const release = vi.fn()
    registerReviewCheckoutRelease(release)

    const moved = card('in-review')
    expect(releaseCheckoutOnReview(moved, '/repo')).toBe(moved)
    releaseCheckoutOnReview(card('in-progress'), '/repo')
    releaseCheckoutOnReview(card('in-review'), null)

    expect(release).toHaveBeenCalledTimes(1)
    expect(release).toHaveBeenCalledWith('/repo', 'T1')
  })
})

describe('KanbanService local board storage on init', () => {
  let repoDir: string

  beforeEach(() => {
    repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-kanban-git-'))
    execFileSync('git', ['init', '-q'], { cwd: repoDir })
    registerDefaultBoardStorageResolver(() => 'exclude')
  })

  afterEach(() => {
    registerDefaultBoardStorageResolver(() => 'exclude')
    fs.rmSync(repoDir, { recursive: true, force: true })
  })

  it('defaults to .git/info/exclude and keeps git status clean after init and card creation', async () => {
    const svc = new KanbanService(() => repoDir)
    await svc.init()
    await svc.createCard({ title: 'Local task', status: 'todo' })

    const excludeContent = fs.readFileSync(path.join(repoDir, '.git/info/exclude'), 'utf8')
    for (const entry of KANBAN_LOCAL_GIT_ENTRIES) {
      expect(excludeContent).toContain(entry)
    }
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: repoDir }).toString()).toBe('')
    expect(fs.existsSync(path.join(repoDir, '.gitignore'))).toBe(false)
  })

  it('supports .gitignore storage option', async () => {
    const svc = new KanbanService(() => repoDir)
    await svc.init({ storage: 'gitignore' })

    const gitignore = fs.readFileSync(path.join(repoDir, '.gitignore'), 'utf8')
    for (const entry of KANBAN_LOCAL_GIT_ENTRIES) {
      expect(gitignore).toContain(entry)
    }
    const status = execFileSync('git', ['status', '--porcelain'], { cwd: repoDir }).toString()
    expect(status).toContain('.gitignore')
    expect(status).not.toContain('.kleron/board.json')
  })

  it('supports tracked storage option without touching git exclude files', async () => {
    const svc = new KanbanService(() => repoDir)
    await svc.init({ storage: 'tracked' })

    expect(fs.existsSync(path.join(repoDir, '.gitignore'))).toBe(false)
    const excludeContent = fs.readFileSync(path.join(repoDir, '.git/info/exclude'), 'utf8')
    expect(excludeContent).not.toContain('.kleron/board.json')
    const status = execFileSync('git', ['status', '--porcelain'], { cwd: repoDir }).toString()
    expect(status).toContain('.kleron/')
  })

  it('honours the registered default storage resolver when options are omitted', async () => {
    registerDefaultBoardStorageResolver(() => 'gitignore')
    const svc = new KanbanService(() => repoDir)
    await svc.init()

    const gitignore = fs.readFileSync(path.join(repoDir, '.gitignore'), 'utf8')
    expect(gitignore).toContain('.kleron/board.json')
  })

  it('skips git exclude cleanly in a non-git folder', async () => {
    const plainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-kanban-plain-'))
    try {
      const svc = new KanbanService(() => plainDir)
      await svc.init({ storage: 'exclude' })
      expect(await svc.isInitialized()).toBe(true)
      expect(fs.existsSync(path.join(plainDir, '.gitignore'))).toBe(false)
      expect(fs.existsSync(path.join(plainDir, '.git'))).toBe(false)
    } finally {
      fs.rmSync(plainDir, { recursive: true, force: true })
    }
  })
})

describe('recordBoardRecovery', () => {
  const base = {
    persist: false,
    cardCount: 3,
    unparseable: [] as string[],
    cardsDirError: null as string | null,
    workstreamsError: null as string | null
  }

  beforeEach(() => {
    diag.records.length = 0
  })

  it('picks the level by what was lost and folds repeats per root and cause', () => {
    const t = 1_000_000
    recordBoardRecovery({ ...base, root: '/r1' }, t)
    recordBoardRecovery({ ...base, root: '/r1' }, t + 1)
    recordBoardRecovery({ ...base, root: '/r2', cardsDirError: 'ENOENT' }, t)
    recordBoardRecovery({ ...base, root: '/r3', cardsDirError: 'EACCES' }, t)
    recordBoardRecovery({ ...base, root: '/r4', workstreamsError: 'boom' }, t)
    expect(diag.records.map((r) => [r.data?.pmRoot, r.level])).toEqual([
      ['/r1', 'debug'],
      ['/r2', 'info'],
      ['/r3', 'warn'],
      ['/r4', 'warn']
    ])
    recordBoardRecovery({ ...base, root: '/r1' }, t + 11 * 60_000)
    expect(diag.records.at(-1)?.data).toMatchObject({ pmRoot: '/r1', repeats: 1 })
  })

  it('caps the listed file names but keeps the full count', () => {
    const unparseable = Array.from({ length: 30 }, (_, i) => `c${i}.md`)
    recordBoardRecovery({ ...base, root: '/many', unparseable }, 5)
    expect(diag.records[0].data).toMatchObject({ unparseableCount: 30 })
    expect(diag.records[0].data?.files).toHaveLength(20)
  })
})
