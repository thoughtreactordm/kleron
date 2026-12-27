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
const diagnostics = vi.hoisted(() => ({ records: [] as Array<{ tag: string }> }))
vi.mock('../../diagnostics/mainDiagnostics', () => ({
  getDiagnosticsLog: () => ({ record: (r: { tag: string }) => diagnostics.records.push(r) })
}))

const state = vi.hoisted(() => ({
  // The visible space's PM root.
  current: null as string | null,
  // The PM root of the live space being pruned; null once it has closed.
  live: null as string | null,
  folders: [] as string[],
  listed: [] as string[],
  liveIds: [] as string[],
  // When set, `git worktree list` fails with this message.
  listError: null as string | null,
  // Runs inside `git for-each-ref`, i.e. between the two awaits.
  duringForEachRef: null as (() => void) | null
}))

vi.mock('../projectState', () => ({
  getCurrentProjectPath: () => state.current,
  workspaceForPmRoot: (pm: string) =>
    pm === state.live ? { folders: state.folders.map((path) => ({ path })) } : null
}))

vi.mock('../../git/WorktreeService', () => ({
  listAllWorktrees: async (folderPath: string) => {
    state.listed.push(folderPath)
    if (state.listError) throw new Error(state.listError)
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

import {
  pruneStaleBindings,
  bindTaskWorktree,
  handleWorktreeMerged,
  listTaskBindings
} from '../TaskWorktreeService'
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
    state.live = A
    state.folders = [A]
    state.listed = []
    state.liveIds = []
    state.duringForEachRef = null
    state.listError = null
    diagnostics.records = []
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
      state.live = B
    }

    await pruneStaleBindings(A)

    expect(errors).toEqual([])
    // The closed project's chat.db is not reopened.
    expect(chat.opens).toEqual([])
  })

  it('prunes a space that opened behind the visible one (WS35-10)', async () => {
    bindTaskWorktree(A, { taskId: 'stale', worktreeId: 'wt-gone' })
    state.current = B
    await pruneStaleBindings(A)
    expect(listTaskBindings(A)).toEqual([])
  })

  it('does nothing for a project that is no longer open', async () => {
    state.current = B
    state.live = B
    await pruneStaleBindings(A)
    expect(state.listed).toEqual([])
    expect(chat.opens).toEqual([])
  })

  it('an unreadable repo is reported once, and prunes nothing', async () => {
    bindTaskWorktree(A, { taskId: 'kept', worktreeId: 'wt-1' })
    state.listError =
      "fatal: detected dubious ownership in repository at '/projects/a'\n" +
      'To add an exception for this directory, call:\n\n\tgit config --global --add safe.directory /projects/a'
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    await pruneStaleBindings(A)
    await pruneStaleBindings(A) // a second project open or Retry

    expect(errors).toEqual([])
    expect(warn).toHaveBeenCalledTimes(1)
    expect(diagnostics.records.map((r) => r.tag)).toEqual(['git:repo-unreadable'])
    expect(listTaskBindings(A).map((b) => b.taskId)).toEqual(['kept'])
  })

  it('a folder that is not a repo has no worktrees, so its stale bindings go', async () => {
    bindTaskWorktree(A, { taskId: 'stale', worktreeId: 'wt-1' })
    state.listError = 'fatal: not a git repository (or any of the parent directories): .git'

    await pruneStaleBindings(A)

    expect(errors).toEqual([])
    expect(diagnostics.records).toEqual([])
    expect(listTaskBindings(A)).toEqual([])
  })
})

describe('handleWorktreeMerged', () => {
  it('unlinks the card, unless the worktree was kept with work still to merge', async () => {
    closeChatDatabase(A)
    bindTaskWorktree(A, { taskId: 'T1', worktreeId: 'wt-1', conversationId: null })

    await handleWorktreeMerged(A, 'wt-1', true)
    expect(listTaskBindings(A).map((b) => b.taskId)).toEqual(['T1'])

    await handleWorktreeMerged(A, 'wt-1')
    expect(listTaskBindings(A)).toEqual([])
  })
})
