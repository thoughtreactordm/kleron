import { beforeEach, describe, expect, it, vi } from 'vitest'

// WS16-25: a project switch during the prune's git work closes that project's
// chat.db. The prune must neither use the closed handle nor reopen the db.

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', getVersion: () => '0.0.0-test' },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('../windowBroadcast', () => ({ broadcast: () => {}, onBroadcast: () => () => {} }))
vi.mock('../SettingsService', () => ({ settingsService: { get: () => undefined } }))
vi.mock('../KanbanService', () => ({ kanbanServiceFor: () => ({}) }))

const state = vi.hoisted(() => ({
  current: null as string | null,
  folders: [] as string[],
  listed: [] as string[],
  liveIds: [] as string[],
  // Runs inside `git for-each-ref`, i.e. between the two awaits.
  duringForEachRef: null as (() => void) | null
}))

vi.mock('../projectState', () => ({
  getCurrentProjectPath: () => state.current,
  getWorkspace: () => ({ folders: state.folders.map((path) => ({ path })) })
}))

vi.mock('../../git/WorktreeService', () => ({
  listWorktrees: async (folderPath: string) => {
    state.listed.push(folderPath)
    return state.liveIds.map((id) => ({ id }))
  }
}))

vi.mock('../../git/gitService', () => ({
  createGit: () => ({
    raw: async () => {
      state.duringForEachRef?.()
      return ''
    }
  })
}))

// better-sqlite3 is built for Electron's ABI, so chat.db runs on node:sqlite.
// A closed DatabaseSync throws on prepare, like better-sqlite3 does.
const chat = vi.hoisted(() => ({ opens: [] as string[] }))
vi.mock('../ChatDatabase', async () => {
  const { DatabaseSync } = await import('node:sqlite')
  const dbs = new Map<string, InstanceType<typeof DatabaseSync>>()
  return {
    getChatDatabase: (projectPath: string) => {
      let db = dbs.get(projectPath)
      if (!db) {
        chat.opens.push(projectPath)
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
    closeChatDatabase: (projectPath: string) => {
      dbs.get(projectPath)?.close()
      dbs.delete(projectPath)
    }
  }
})

import { pruneStaleBindings, bindTaskWorktree, listTaskBindings } from '../TaskWorktreeService'
import { closeChatDatabase } from '../ChatDatabase'

const A = '/projects/a'
const B = '/projects/b'

describe('pruneStaleBindings', () => {
  let errors: unknown[][]

  beforeEach(() => {
    closeChatDatabase(A)
    closeChatDatabase(B)
    chat.opens = []
    state.current = A
    state.folders = [A]
    state.listed = []
    state.liveIds = []
    state.duringForEachRef = null
    errors = []
    vi.spyOn(console, 'error').mockImplementation((...args) => {
      errors.push(args)
    })
  })

  it('removes bindings whose worktree is gone and keeps live ones', async () => {
    bindTaskWorktree(A, { taskId: 'live', worktreeId: 'wt-1' })
    bindTaskWorktree(A, { taskId: 'stale', worktreeId: 'wt-2' })
    state.liveIds = ['wt-1']

    await pruneStaleBindings(A)

    expect(listTaskBindings(A).map((b) => b.taskId)).toEqual(['live'])
    expect(errors).toEqual([])
  })

  it('lists worktrees in every workspace folder, not just the active repo', async () => {
    state.folders = [A, B]
    await pruneStaleBindings(A)
    expect(state.listed).toEqual([A, B])
  })

  it('exits cleanly when the project closes during the git work', async () => {
    bindTaskWorktree(A, { taskId: 'stale', worktreeId: 'wt-gone' })
    chat.opens = []
    state.duringForEachRef = () => {
      closeChatDatabase(A)
      state.current = B
    }

    await pruneStaleBindings(A)

    expect(errors).toEqual([])
    // The closed project's chat.db is not reopened.
    expect(chat.opens).toEqual([])
  })

  it('does nothing for a project that is no longer open', async () => {
    state.current = B
    await pruneStaleBindings(A)
    expect(state.listed).toEqual([])
    expect(chat.opens).toEqual([])
  })
})
