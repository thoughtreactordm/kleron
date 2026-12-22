import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, type ApiMock } from './_harness'
import { useGitStore } from '../git'
import { useAppStore } from '../app'
import { useWorkspaceStore } from '../workspace'
import { useProjectLifecycle } from '../../composables/useProjectLifecycle'
import type { Project } from '../../types'
import type { Workspace } from '../../../../shared/workspace'

// ---------------------------------------------------------------------------
// Every window gets one `git:changed` per workspace root. A refresh used to
// ignore which root changed: it ran `git status` on every root plus the git
// panel's commands for each event, and overlapping passes stacked up. A
// five-folder workspace of large repos pegged the CPU with git processes on
// macOS. These tests lock the scoping and the coalescing.
// ---------------------------------------------------------------------------

const ROOTS = ['/a', '/b', '/c']

function stubGit(mock: ApiMock): void {
  Object.assign(mock.api, {
    gitStatus: vi.fn(async () => ({ ok: true, branch: 'main', isDirty: false })),
    gitStatusesForRoots: vi.fn(async (roots: string[]) =>
      Object.fromEntries(roots.map((r) => [r, []]))
    ),
    gitPanelStatus: vi.fn(async () => ({
      staged: [],
      unstaged: [],
      untracked: [],
      unpushed: 0,
      hasUpstream: false,
      ahead: 0,
      behind: 0
    })),
    gitLog: vi.fn(async () => []),
    gitBranches: vi.fn(async () => ({ local: ['main'], remote: [] }))
  })
}

describe('git store — refresh scope', () => {
  let mock: ApiMock

  beforeEach(async () => {
    mock = setupHarness()
    useAppStore().currentProject = { path: '/a', name: 'a' } as Project
    useWorkspaceStore().workspace = {
      id: 'w1',
      name: 'ws',
      filePath: null,
      folders: ROOTS.map((p, i) => ({ id: `f${i}`, path: p, name: p, available: true })),
      pmRootId: 'f0',
      activeRepo: { kind: 'folder', folderId: 'f0' }
    } as Workspace
    stubGit(mock)
    // Let the store's on-open refresh finish so each test counts only its own calls.
    await useGitStore().refresh()
    vi.clearAllMocks()
  })

  it('decorates only the changed root and skips the panel for a non-active root', async () => {
    await useGitStore().refresh({ root: '/b', refs: false })

    expect(mock.api.gitStatusesForRoots).toHaveBeenCalledExactlyOnceWith(['/b'])
    expect(mock.api.gitStatus).not.toHaveBeenCalled()
    expect(mock.api.gitPanelStatus).not.toHaveBeenCalled()
  })

  it('refreshes the panel for the active root', async () => {
    await useGitStore().refresh({ root: '/a', refs: false })

    expect(mock.api.gitStatusesForRoots).toHaveBeenCalledExactlyOnceWith(['/a'])
    expect(mock.api.gitPanelStatus).toHaveBeenCalledTimes(1)
  })

  it('refreshes the panel when another root reports a ref move', async () => {
    // A commit in the active worktree moves a ref in its parent repo's folder.
    await useGitStore().refresh({ root: '/b', refs: true })

    expect(mock.api.gitPanelStatus).toHaveBeenCalledTimes(1)
  })

  it('merges a burst of per-root events into one pass', async () => {
    const git = useGitStore()
    await Promise.all(ROOTS.map((root) => git.refresh({ root, refs: true })))

    expect(mock.api.gitStatusesForRoots).toHaveBeenCalledExactlyOnceWith(ROOTS)
    expect(mock.api.gitStatus).toHaveBeenCalledTimes(1)
    expect(mock.api.gitPanelStatus).toHaveBeenCalledTimes(1)
  })

  it('runs one trailing pass for events that arrive mid-pass', async () => {
    const git = useGitStore()
    let release!: () => void
    const statusesForRoots = vi.fn(async (roots: string[]) =>
      Object.fromEntries(roots.map((r) => [r, []]))
    )
    statusesForRoots.mockImplementationOnce(
      (roots: string[]) =>
        new Promise((resolve) => {
          release = () => resolve(Object.fromEntries(roots.map((r) => [r, []])))
        })
    )
    Object.assign(mock.api, { gitStatusesForRoots: statusesForRoots })

    const first = git.refresh({ root: '/b', refs: false })
    await vi.waitFor(() => expect(mock.api.gitStatusesForRoots).toHaveBeenCalledTimes(1))
    // Two more while the first pass is still waiting on git.
    const second = git.refresh({ root: '/c', refs: false })
    const third = git.refresh({ root: '/b', refs: false })
    release()
    await Promise.all([first, second, third])

    expect(mock.api.gitStatusesForRoots).toHaveBeenCalledTimes(2)
    expect(mock.api.gitStatusesForRoots).toHaveBeenLastCalledWith(['/b', '/c'])
  })

  it('drops an in-flight gitStatus from the left space so the old branch never shows under the new project', async () => {
    const git = useGitStore()
    let resolveOldStatus!: (value: { ok: true; branch: string; isDirty: boolean }) => void
    const gitStatus = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<{ ok: true; branch: string; isDirty: boolean }>((resolve) => {
            resolveOldStatus = resolve
          })
      )
      .mockResolvedValue({ ok: true, branch: 'new-project-branch', isDirty: false })
    Object.assign(mock.api, { gitStatus })

    // Start a refresh while on Space A.
    const inFlight = git.refresh()
    await vi.waitFor(() => expect(gitStatus).toHaveBeenCalledTimes(1))

    // Leave Space A before its gitStatus resolves.
    await useProjectLifecycle().emitLeave('space:/a')
    expect(git.branch).toBeNull()

    // Space A's stale response lands after leave: it must be ignored.
    resolveOldStatus({ ok: true, branch: 'stale-old-branch', isDirty: true })
    await inFlight

    expect(git.branch).toBeNull()
    expect(git.isDirty).toBe(false)
  })
})
