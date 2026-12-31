// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Reads that run before a project/workspace is open (boot on /welcome, a
// project switch) must answer instead of throwing: Electron logs every thrown
// IPC handler as an error, which buried real errors in every launch log.

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  roots: [] as string[],
  listTaskBindings: vi.fn((projectPath: string) => [{ taskId: `in ${projectPath}` }]),
  isGitWorkTree: vi.fn(async () => true),
  assertWithinWorkspace: vi.fn((dir: string) => {
    if (h.roots.length === 0) throw new Error('No workspace is open')
    return dir
  })
}))

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp' },
  dialog: {},
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => h.handlers.set(channel, fn),
    on: vi.fn()
  }
}))
vi.mock('../../services/TaskWorktreeService', () => ({
  bindTaskWorktree: vi.fn(),
  unbindTaskWorktree: vi.fn(),
  listTaskBindings: h.listTaskBindings,
  claimPinnedCardForConversation: vi.fn(async () => null),
  releaseChatAssignment: vi.fn(() => false),
  pruneStaleBindings: vi.fn()
}))
vi.mock('../../services/projectState', () => ({
  getCurrentProjectPath: () => null,
  getPmRoot: () => null,
  getWorkspaceRoots: () => h.roots,
  assertWithinWorkspace: h.assertWithinWorkspace
}))
vi.mock('../../git/WorktreeService', () => ({
  isGitWorkTree: h.isGitWorkTree,
  initProjectRepo: vi.fn()
}))
vi.mock('../../services/workspacePersistence', () => ({}))
vi.mock('../../services/ProjectClaimRegistry', () => ({}))
vi.mock('../../window/WindowManager', () => ({}))
vi.mock('../../preview/PreviewSessionManager', () => ({}))
vi.mock('../../services/ChatDatabase', () => ({}))
vi.mock('../../services/KanbanWatcher', () => ({}))
vi.mock('../../services/WorkstreamWatcher', () => ({}))
vi.mock('../../services/WikiWatcher', () => ({}))
vi.mock('../../services/ProseConfigService', () => ({}))
vi.mock('../kanbanHandlers', () => ({}))
vi.mock('../wikiHandlers', () => ({}))
vi.mock('../lspHandlers', () => ({}))
vi.mock('../spaceHandlers', () => ({}))
vi.mock('../../services/AgentSessionService', () => ({}))
vi.mock('../../services/chatDbRouting', () => ({
  SCRATCH_PROJECT_KEY: '<welcome-scratch>',
  chatDbRouter: {
    projectFor: () => '<welcome-scratch>',
    spaceRootOf: () => undefined
  }
}))
vi.mock('../../services/windowBroadcast', () => ({ broadcast: vi.fn() }))

import { registerTaskBindingHandlers } from '../taskBindingHandlers'
import { registerProjectHandlers } from '../projectHandlers'
import type { FileWatcherService } from '../../services/FileWatcherService'

function invoke(channel: string, ...args: unknown[]): unknown {
  const fn = h.handlers.get(channel)
  if (!fn) throw new Error(`no handler for ${channel}`)
  return fn({}, ...args)
}

describe('task binding handlers with no project open', () => {
  let projectPath: string | null

  beforeEach(() => {
    h.handlers.clear()
    projectPath = null
    registerTaskBindingHandlers(() => projectPath)
  })

  it('task:listBindings returns an empty list', () => {
    expect(invoke('task:listBindings')).toEqual([])
    expect(h.listTaskBindings).not.toHaveBeenCalled()
  })

  it('task:listBindings lists the open project once there is one', () => {
    projectPath = '/p'
    expect(invoke('task:listBindings')).toEqual([{ taskId: 'in /p' }])
  })

  it('bind and unbind still throw', () => {
    expect(() => invoke('task:bindWorktree', { taskId: 't', worktreeId: 'w' })).toThrow(
      /No project is open/
    )
    expect(() => invoke('task:unbindWorktree', 't')).toThrow(/No project is open/)
  })

  it('task:claimPinnedCard and task:releaseChatAssignment answer cleanly with no project', async () => {
    await expect(
      invoke('task:claimPinnedCard', { conversationId: 'c1', taskIds: ['t1'] })
    ).resolves.toBeNull()
    expect(invoke('task:releaseChatAssignment', { taskId: 't1', conversationId: 'c1' })).toBe(false)
  })
})

describe('project:gitState with no workspace roots', () => {
  beforeEach(() => {
    h.handlers.clear()
    h.roots = []
    h.isGitWorkTree.mockClear()
    registerProjectHandlers({} as FileWatcherService)
  })

  it('answers unknown instead of throwing', async () => {
    await expect(invoke('project:gitState', '/p')).resolves.toEqual({ isRepo: null })
    expect(h.isGitWorkTree).not.toHaveBeenCalled()
  })

  it('checks the folder once the workspace has roots', async () => {
    h.roots = ['/p']
    await expect(invoke('project:gitState', '/p')).resolves.toEqual({ isRepo: true })
  })

  it('project:initGit keeps the workspace assertion', async () => {
    await expect(invoke('project:initGit', '/p')).rejects.toThrow(/No workspace is open/)
  })
})
