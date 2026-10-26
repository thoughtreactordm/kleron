import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Run } from '../../../shared/familiar/types'
import { checkoutRunBranch, readRunDiff, readRunWorkspace } from '../runWorkspace'
import { createFamiliarGit } from '../worktree'

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

const BRANCH = 'wt/familiar-01card'

describe('a Familiar run branch, read from git (WS31-15)', () => {
  let repo: string
  let wt: string
  let base: string

  function run(over: Partial<Run> = {}): Run {
    return {
      id: 'r1',
      mandateId: 'm1',
      trigger: 'goal',
      goalRef: '01CARD',
      state: 'done',
      worktree: wt,
      recovery: { branch: BRANCH, base, worktree: wt },
      costUsd: 0,
      summary: null,
      createdAt: 1,
      startedAt: 1,
      finishedAt: 2,
      ...over
    }
  }

  beforeEach(async () => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), 'familiar-ws-'))
    git(repo, 'init', '-q', '-b', 'main')
    git(repo, 'config', 'user.email', 'test@example.com')
    git(repo, 'config', 'user.name', 'Test')
    fs.writeFileSync(path.join(repo, 'keep.txt'), 'keep\n')
    fs.writeFileSync(path.join(repo, 'edit.txt'), 'before\n')
    fs.writeFileSync(path.join(repo, 'gone.txt'), 'gone\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-q', '-m', 'init')

    const familiarGit = createFamiliarGit()
    wt = await familiarGit.ensureWorktree(repo)
    base = await familiarGit.head(repo)
    await familiarGit.checkout(wt, BRANCH, base)
    fs.writeFileSync(path.join(wt, 'edit.txt'), 'after\n')
    fs.writeFileSync(path.join(wt, 'new.txt'), 'new\n')
    fs.rmSync(path.join(wt, 'gone.txt'))
    git(wt, 'add', '-A')
    git(wt, 'commit', '-q', '-m', 'work')
  })

  afterEach(() => {
    fs.rmSync(repo, { recursive: true, force: true })
  })

  it('lists committed changes and the worktree state while it holds the branch', async () => {
    fs.writeFileSync(path.join(wt, 'wip.txt'), 'half done\n')
    const ws = await readRunWorkspace({ run: run(), projectRoot: repo })
    expect(ws).toMatchObject({
      branch: BRANCH,
      branchExists: true,
      worktreeExists: true,
      worktreeBranch: BRANCH,
      checkoutBranch: 'main',
      pr: null
    })
    expect(ws.files).toEqual([
      { path: 'edit.txt', status: 'modified', uncommitted: false },
      { path: 'gone.txt', status: 'deleted', uncommitted: false },
      { path: 'new.txt', status: 'added', uncommitted: false },
      { path: 'wip.txt', status: 'added', uncommitted: true }
    ])
  })

  it("reads the diff from git once the worktree moved on to another card's branch", async () => {
    await createFamiliarGit().release(wt, BRANCH)
    git(wt, 'switch', '-q', '-c', 'wt/familiar-02other')
    fs.writeFileSync(path.join(wt, 'edit.txt'), 'another card\n')

    const ws = await readRunWorkspace({ run: run(), projectRoot: repo })
    expect(ws.worktreeBranch).toBe('wt/familiar-02other')
    expect(ws.files.map((f) => f.path)).toEqual(['edit.txt', 'gone.txt', 'new.txt'])

    const diff = await readRunDiff({ run: run(), projectRoot: repo })
    expect(diff).toEqual([
      { path: 'edit.txt', original: 'before\n', modified: 'after\n' },
      { path: 'gone.txt', original: 'gone\n', modified: '' },
      { path: 'new.txt', original: '', modified: 'new\n' }
    ])
  })

  it('checks the branch out in the main checkout once the worktree lets go of it', async () => {
    await expect(checkoutRunBranch({ run: run(), projectRoot: repo })).rejects.toThrow(
      /Familiar worktree still holds/
    )
    await createFamiliarGit().release(wt, BRANCH)
    await checkoutRunBranch({ run: run(), projectRoot: repo })
    expect(git(repo, 'branch', '--show-current')).toBe(BRANCH)
  })

  it('says so when the branch is gone', async () => {
    await createFamiliarGit().release(wt, BRANCH)
    git(repo, 'branch', '-D', BRANCH)
    const ws = await readRunWorkspace({ run: run(), projectRoot: repo })
    expect(ws).toMatchObject({ branchExists: false, files: [] })
    await expect(readRunDiff({ run: run(), projectRoot: repo })).rejects.toThrow(/no longer exists/)
    await expect(checkoutRunBranch({ run: run(), projectRoot: repo })).rejects.toThrow(
      /no longer exists/
    )
  })
})
