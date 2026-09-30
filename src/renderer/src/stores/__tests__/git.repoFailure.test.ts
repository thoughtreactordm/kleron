import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, type ApiMock } from './_harness'
import { useGitStore } from '../git'
import { useAppStore } from '../app'
import type { Project } from '../../types'
import type { GitRepoFailure, GitStatusResult } from '../../../../shared/gitHealth'

// ---------------------------------------------------------------------------
// A repo git refuses to read (e.g. "dubious ownership") fails on every 5s poll.
// These tests lock that the store reports it once, stops the rest of the git
// polling while it persists, never rejects from `refresh()` (its poll callers
// don't catch), and recovers when git can read the repo again.
// ---------------------------------------------------------------------------

const UNSAFE: GitRepoFailure = {
  kind: 'unsafe-repository',
  message: "fatal: detected dubious ownership in repository at '/proj'",
  fixCommand: "git config --global --add safe.directory '/proj'"
}

function stubGit(mock: ApiMock, status: () => GitStatusResult): void {
  Object.assign(mock.api, {
    gitStatus: vi.fn(async () => status()),
    gitStatusesForRoots: vi.fn(async (roots: string[]) =>
      Object.fromEntries(roots.map((r) => [r, []]))
    ),
    gitFileStatus: vi.fn(async () => ({ staged: [], unstaged: [], untracked: [] })),
    gitLog: vi.fn(async () => []),
    gitUnpushedCount: vi.fn(async () => 0),
    gitHasUpstream: vi.fn(async () => false),
    gitAheadBehind: vi.fn(async () => ({ ahead: 0, behind: 0 })),
    gitBranches: vi.fn(async () => ({ local: ['main'], remote: [] }))
  })
}

describe('git store — repo git cannot read', () => {
  let mock: ApiMock

  beforeEach(() => {
    mock = setupHarness()
    useAppStore().currentProject = { path: '/proj', name: 'proj' } as Project
  })

  it('records the failure and skips the rest of the git polling', async () => {
    stubGit(mock, () => ({ ok: false, failure: UNSAFE }))
    const git = useGitStore()
    await git.refresh()
    await git.refresh()

    expect(git.repoFailure).toEqual(UNSAFE)
    expect(git.branch).toBeNull()
    expect(mock.api.gitFileStatus).not.toHaveBeenCalled()
    expect(mock.api.gitLog).not.toHaveBeenCalled()
    expect(mock.api.gitBranches).not.toHaveBeenCalled()
  })

  it('clears the failure and resumes polling once git can read the repo', async () => {
    let result: GitStatusResult = { ok: false, failure: UNSAFE }
    stubGit(mock, () => result)
    const git = useGitStore()
    await git.refresh()
    expect(git.repoFailure).not.toBeNull()

    result = { ok: true, branch: 'master', isDirty: false }
    await git.refresh()

    expect(git.repoFailure).toBeNull()
    expect(git.branch).toBe('master')
    expect(mock.api.gitFileStatus).toHaveBeenCalledTimes(1)
  })

  it('waits quietly while main has no active repo yet', async () => {
    stubGit(mock, () => ({
      ok: false,
      failure: { kind: 'no-active-repo', message: 'No active repository' }
    }))
    const git = useGitStore()
    await git.refresh()

    expect(git.repoFailure).toBeNull()
    expect(mock.api.gitFileStatus).not.toHaveBeenCalled()
  })

  it('does not reject when a panel call fails transiently', async () => {
    stubGit(mock, () => ({ ok: true, branch: 'main', isDirty: false }))
    Object.assign(mock.api, {
      gitFileStatus: vi.fn(async () => {
        throw new Error('index.lock exists')
      })
    })
    const git = useGitStore()

    await expect(git.refresh()).resolves.toBeUndefined()
    expect(git.repoFailure).toBeNull()
    expect(git.branch).toBe('main')
  })
})
