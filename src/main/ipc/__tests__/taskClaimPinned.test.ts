// @vitest-environment node
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  broadcasts: [] as { channel: string; args: unknown[] }[]
}))

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0-test' },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => h.handlers.set(channel, fn)
  }
}))

vi.mock('../../services/windowBroadcast', () => ({
  broadcast: (channel: string, ...args: unknown[]) => h.broadcasts.push({ channel, args }),
  onBroadcast: () => () => {}
}))

vi.mock('../../services/SettingsService', () => ({
  settingsService: {
    get: () => undefined,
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
    hashProjectPath: (projectPath: string) => projectPath
  }
})

vi.mock('../../git/WorktreeService', () => ({
  listAllWorktrees: async () => []
}))
vi.mock('../../git/gitService', () => ({ createGit: () => ({}) }))

import { KanbanService } from '../../services/KanbanService'
import {
  bindTaskWorktree,
  getBindingForConversation,
  listTaskBindings,
  unbindTaskWorktree
} from '../../services/TaskWorktreeService'
import {
  SCRATCH_PROJECT_KEY,
  createChatDbRouter,
  type ChatDbRouter
} from '../../services/chatDbRouting'
import {
  buildSingleFolderWorkspace,
  getCurrentProjectPath,
  getLiveRoots,
  pmRootOfLiveRoot
} from '../../services/projectState'
import {
  closeAllSpaces,
  showOnlyFolder,
  showWorkspace
} from '../../services/__tests__/spaceFixtures'
import { boundTaskIdCache } from '../../kleron-tools/conversation'
import { TASK_BINDINGS_CHANGED_CHANNEL, type TaskWorktreeBinding } from '../../../shared/kanban'
import { registerTaskBindingHandlers } from '../taskBindingHandlers'

function invoke<T>(channel: string, ...args: unknown[]): T {
  const fn = h.handlers.get(channel)
  if (!fn) throw new Error(`no handler for ${channel}`)
  return fn({}, ...args) as T
}

let root: string
let spaceA: string
let spaceB: string
let boardA: KanbanService
let boardB: KanbanService
let router: ChatDbRouter

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'kleron-claim-pinned-'))
  spaceA = join(root, 'space-a')
  spaceB = join(root, 'space-b')
  boardA = new KanbanService(() => spaceA)
  boardB = new KanbanService(() => spaceB)
  await boardA.init()
  await boardB.init()
})

afterAll(() => {
  closeAllSpaces()
  rmSync(root, { recursive: true, force: true })
})

beforeEach(() => {
  h.handlers.clear()
  boundTaskIdCache.clear()
  for (const p of [spaceA, spaceB]) {
    for (const b of listTaskBindings(p)) unbindTaskWorktree(p, b.taskId)
  }
  // Open spaceB first, then spaceA, so both are live while spaceA is the visible space.
  showOnlyFolder(spaceB)
  showWorkspace(buildSingleFolderWorkspace(spaceA)!)
  h.broadcasts.length = 0

  router = createChatDbRouter({
    visibleProject: getCurrentProjectPath,
    liveRoots: getLiveRoots,
    pmRootOf: pmRootOfLiveRoot
  })
  registerTaskBindingHandlers(() => getCurrentProjectPath(), router)
})

describe('task:claimPinnedCard and task:releaseChatAssignment', () => {
  it('claims an unassigned pinned card on the chat board without moving its column', async () => {
    const card = await boardA.createCard({ title: 'Pin me', status: 'todo' })
    router.pin(spaceA, ['conv-a1'])

    const binding = await invoke<Promise<TaskWorktreeBinding | null>>('task:claimPinnedCard', {
      conversationId: 'conv-a1',
      taskIds: [card.taskId]
    })

    expect(binding?.taskId).toBe(card.taskId)
    expect(binding?.conversationId).toBe('conv-a1')
    expect(binding?.worktreeId).toBeNull()
    expect(getBindingForConversation(spaceA, 'conv-a1')?.taskId).toBe(card.taskId)
    // Column must stay unchanged.
    expect((await boardA.getCard(card.taskId))?.status).toBe('todo')
    expect(h.broadcasts.some((b) => b.channel === TASK_BINDINGS_CHANGED_CHANNEL)).toBe(true)
  })

  it('checks and binds against the chat own hidden space, leaving the visible space alone', async () => {
    const cardB = await boardB.createCard({ title: 'Hidden space card', status: 'todo' })
    router.pin(spaceB, ['conv-b1'])

    const binding = await invoke<Promise<TaskWorktreeBinding | null>>('task:claimPinnedCard', {
      conversationId: 'conv-b1',
      taskIds: [cardB.taskId]
    })

    expect(binding?.taskId).toBe(cardB.taskId)
    expect(getBindingForConversation(spaceB, 'conv-b1')?.taskId).toBe(cardB.taskId)
    expect(listTaskBindings(spaceA)).toHaveLength(0)
    // Broadcasts only fire for the visible space (spaceA), never replacing spaceA's list with spaceB's.
    expect(h.broadcasts.filter((b) => b.channel === TASK_BINDINGS_CHANGED_CHANNEL)).toHaveLength(0)
  })

  it('skips cards not on the chat own board and binds the first eligible card in order', async () => {
    const cardA = await boardA.createCard({ title: 'From space A', status: 'todo' })
    const cardB1 = await boardB.createCard({ title: 'Already bound in B', status: 'todo' })
    const cardB2 = await boardB.createCard({ title: 'First eligible in B', status: 'todo' })
    const cardB3 = await boardB.createCard({ title: 'Second eligible in B', status: 'todo' })
    bindTaskWorktree(spaceB, { taskId: cardB1.taskId, worktreeId: 'wt-b1', conversationId: null })
    router.pin(spaceB, ['conv-b2'])

    const binding = await invoke<Promise<TaskWorktreeBinding | null>>('task:claimPinnedCard', {
      conversationId: 'conv-b2',
      taskIds: [cardA.taskId, cardB1.taskId, cardB2.taskId, cardB3.taskId]
    })

    expect(binding?.taskId).toBe(cardB2.taskId)
    expect(listTaskBindings(spaceB).map((b) => b.taskId)).toEqual([cardB1.taskId, cardB2.taskId])
  })

  it('returns null for a Hub chat or a closed space without touching the visible space', async () => {
    const cardA = await boardA.createCard({ title: 'Space A card', status: 'todo' })
    router.pin(SCRATCH_PROJECT_KEY, ['conv-hub'])
    router.pin(join(root, 'closed-space'), ['conv-closed'])

    await expect(
      invoke('task:claimPinnedCard', { conversationId: 'conv-hub', taskIds: [cardA.taskId] })
    ).resolves.toBeNull()
    await expect(
      invoke('task:claimPinnedCard', { conversationId: 'conv-closed', taskIds: [cardA.taskId] })
    ).resolves.toBeNull()
    expect(listTaskBindings(spaceA)).toHaveLength(0)
  })

  it('releases only the conversation own chat-only assignment on Undo, in its own space', async () => {
    const cardB = await boardB.createCard({ title: 'Undo me in B', status: 'todo' })
    router.pin(spaceB, ['conv-b3'])

    await invoke('task:claimPinnedCard', { conversationId: 'conv-b3', taskIds: [cardB.taskId] })
    boundTaskIdCache.set('conv-b3', cardB.taskId)

    // Another conversation cannot undo conv-b3's binding.
    router.pin(spaceB, ['conv-other'])
    expect(
      invoke<boolean>('task:releaseChatAssignment', {
        taskId: cardB.taskId,
        conversationId: 'conv-other'
      })
    ).toBe(false)
    expect(getBindingForConversation(spaceB, 'conv-b3')?.taskId).toBe(cardB.taskId)

    // The owning conversation releases it in spaceB even while spaceA is visible.
    expect(
      invoke<boolean>('task:releaseChatAssignment', {
        taskId: cardB.taskId,
        conversationId: 'conv-b3'
      })
    ).toBe(true)
    expect(getBindingForConversation(spaceB, 'conv-b3')).toBeNull()
    expect(boundTaskIdCache.has('conv-b3')).toBe(false)

    // Never releases a worktree binding.
    bindTaskWorktree(spaceB, {
      taskId: cardB.taskId,
      worktreeId: 'wt-b3',
      conversationId: 'conv-b3'
    })
    expect(
      invoke<boolean>('task:releaseChatAssignment', {
        taskId: cardB.taskId,
        conversationId: 'conv-b3'
      })
    ).toBe(false)
    expect(getBindingForConversation(spaceB, 'conv-b3')?.worktreeId).toBe('wt-b3')
  })
})
