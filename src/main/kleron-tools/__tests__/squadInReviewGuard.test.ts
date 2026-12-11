import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// WS52-6 (SH10): Familiars calling kleron_kanban_move_card(status: "in-review"),
// kleron_kanban_update_card(status: "in-review"), or kleron_task_in_review mid-turn
// receive an instructive non-destructive note instead of prematurely moving the
// card and triggering wrong-directory checks.

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0-test' },
  BrowserWindow: { getAllWindows: () => [] }
}))

vi.mock('../../services/windowBroadcast', () => ({
  broadcast: () => {},
  onBroadcast: () => () => {}
}))

vi.mock('../../services/SettingsService', () => ({
  settingsService: {
    get: (key: string) => (key === 'archive.kanban' ? false : undefined),
    getMode: () => 'advanced'
  }
}))

vi.mock('../../services/ChatDatabase', async () => {
  const { DatabaseSync } = await import('node:sqlite')
  const dbs = new Map<string, InstanceType<typeof DatabaseSync>>()
  return {
    getChatDatabase: (projectPath: string) => {
      let db = dbs.get(projectPath)
      if (!db) {
        db = new DatabaseSync(':memory:')
        db.exec(
          `CREATE TABLE task_worktrees (
             task_id TEXT PRIMARY KEY, worktree_id TEXT,
             conversation_id TEXT, created_at TEXT NOT NULL)`
        )
        dbs.set(projectPath, db)
      }
      return db
    },
    searchMessages: () => [],
    hashProjectPath: (projectPath: string) => projectPath
  }
})

const verifyStart = vi.hoisted(() => vi.fn())
vi.mock('../../services/checks/verifyFlowMain', () => ({
  verifyFlow: {
    verifies: () => true,
    start: verifyStart
  },
  startVerifyOnEntry: (card: unknown) => {
    verifyStart(card)
    return card
  }
}))

import type { Job } from '../../../shared/familiar/squad'
import { kanbanServiceFor } from '../../services/KanbanService'
import { showOnlyFolder } from '../../services/__tests__/spaceFixtures'
import type { KleronToolContext } from '../core'
import { kanbanMoveCard, kanbanUpdateCard, taskInReview } from '../kanban'
import { setSquadAsksBackend, type SquadAsksBackend } from '../squad'

function makeJob(over: Partial<Job> = {}): Job {
  return {
    id: 'job-1',
    familiar: 'pip',
    spaceId: 'space-1',
    cardId: 'card-1',
    trigger: 'agent-todo',
    title: 'Fix checks',
    brief: '# Brief',
    branch: 'pip/fix-checks',
    worktree: '/tmp/wt/pip-fix-checks',
    chatId: 'squad-chat-1',
    state: 'running',
    costUsd: 0,
    costBaseUsd: 0,
    paid: false,
    tries: 0,
    verifyTries: 0,
    createdAt: Date.now(),
    startedAt: Date.now(),
    ...over
  }
}

let root: string
let cardId: string
let activeJob: Job | null

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'kleron-squad-inreview-'))
  showOnlyFolder(root)
  const svc = kanbanServiceFor(root)
  await svc.init()
  const card = await svc.createCard({ title: 'Test card', status: 'in-progress' })
  cardId = card.taskId
})

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

beforeEach(async () => {
  verifyStart.mockReset()
  await kanbanServiceFor(root).moveCard(cardId, 'in-progress')
  activeJob = makeJob({ cardId })
  const stub: SquadAsksBackend = {
    jobFor: ({ chatId }) => (activeJob && chatId === activeJob.chatId ? activeJob : null),
    fileAsk: () => {
      throw new Error('unused')
    },
    actOnAsk: async () => {
      throw new Error('unused')
    },
    fileHandoff: async () => {
      throw new Error('unused')
    },
    remember: async () => {
      throw new Error('unused')
    },
    recall: async () => {
      throw new Error('unused')
    }
  }
  setSquadAsksBackend(stub)
})

afterEach(() => {
  setSquadAsksBackend(null)
})

const ctx = (conversationId = 'squad-chat-1'): KleronToolContext => ({
  conversationId,
  cwd: root,
  brand: 'claude',
  emit: () => {},
  requestDecision: async () => ({ behavior: 'allow' }) as never
})

describe('mid-turn Familiar in-review move guard (WS52-6, SH10)', () => {
  it('kleron_kanban_move_card refuses premature move to in-review and returns instructive note', async () => {
    const res = await kanbanMoveCard.handler({ taskId: cardId, status: 'in-review' }, ctx())
    expect(res.isError).toBeFalsy()
    const payload = JSON.parse(res.content)
    expect(payload).toMatchObject({
      taskId: cardId,
      moved: false,
      note: expect.stringContaining('moves this card to In Review and runs checks automatically')
    })
    expect((await kanbanServiceFor(root).getCard(cardId))?.status).toBe('in-progress')
    expect(verifyStart).not.toHaveBeenCalled()
  })

  it('kleron_kanban_update_card with only status: in-review defers without moving', async () => {
    const res = await kanbanUpdateCard.handler({ taskId: cardId, status: 'in-review' }, ctx())
    expect(res.isError).toBeFalsy()
    const payload = JSON.parse(res.content)
    expect(payload).toMatchObject({
      taskId: cardId,
      moved: false,
      note: expect.stringContaining('moves this card to In Review and runs checks automatically')
    })
    expect((await kanbanServiceFor(root).getCard(cardId))?.status).toBe('in-progress')
    expect(verifyStart).not.toHaveBeenCalled()
  })

  it('kleron_kanban_update_card with status: in-review + other fields applies metadata without moving', async () => {
    const res = await kanbanUpdateCard.handler(
      { taskId: cardId, status: 'in-review', prUrl: 'https://github.com/acme/app/pull/55' },
      ctx()
    )
    expect(res.isError).toBeFalsy()
    const payload = JSON.parse(res.content)
    expect(payload.status).toBe('in-progress')
    expect(payload.prUrl).toBe('https://github.com/acme/app/pull/55')
    expect(payload.note).toContain('moves this card to In Review and runs checks automatically')
    expect((await kanbanServiceFor(root).getCard(cardId))?.status).toBe('in-progress')
    expect(verifyStart).not.toHaveBeenCalled()
  })

  it('kleron_task_in_review detects active squad job and returns instructive note instead of noCardError', async () => {
    const res = await taskInReview.handler({}, ctx())
    expect(res.isError).toBeFalsy()
    const payload = JSON.parse(res.content)
    expect(payload).toMatchObject({
      taskId: cardId,
      moved: false,
      note: expect.stringContaining('moves this card to In Review and runs checks automatically')
    })
    expect((await kanbanServiceFor(root).getCard(cardId))?.status).toBe('in-progress')
    expect(verifyStart).not.toHaveBeenCalled()
  })

  it('allows normal chats and taken-over chats to move the card to in-review', async () => {
    activeJob = makeJob({ cardId, state: 'taken-over' })
    const res = await kanbanMoveCard.handler({ taskId: cardId, status: 'in-review' }, ctx())
    expect(res.isError).toBeFalsy()
    expect((await kanbanServiceFor(root).getCard(cardId))?.status).toBe('in-review')
    expect(verifyStart).toHaveBeenCalled()
  })
})
