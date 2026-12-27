import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { jobBranch, squadSlug, worktreeDirFor } from '../../../../shared/familiar/squad'
import { listWorktrees } from '../../../git/WorktreeService'
import { MissingBaseError, NotARepoError, prepareJobWorktree } from '../jobWorktree'

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

describe('job names (R17)', () => {
  it('names card jobs <familiar>/<ws>-<n>-<slug> and others <familiar>/<slug>', () => {
    expect(jobBranch('pip', 'Dock tabs', 'WS9-4')).toBe('pip/ws9-4-dock-tabs')
    expect(jobBranch('orin', 'Tidy the board: stale In Progress!')).toBe(
      'orin/tidy-the-board-stale-in-progress'
    )
    expect(worktreeDirFor('pip/ws9-4-dock-tabs')).toBe('pip-ws9-4-dock-tabs')
  })

  it('slugs cut at a word, drop accents and never come out empty', () => {
    expect(squadSlug('Café façade rework')).toBe('cafe-facade-rework')
    expect(squadSlug('one two three four five six seven eight nine ten', 20)).toBe(
      'one-two-three-four'
    )
    expect(squadSlug('!!!')).toBe('job')
  })
})

describe('prepareJobWorktree (real repo)', { timeout: 20_000 }, () => {
  let repo: string

  beforeEach(() => {
    repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'squad-wt-')))
    git(repo, 'init', '-q', '-b', 'main')
    git(repo, 'config', 'user.email', 'test@example.com')
    git(repo, 'config', 'user.name', 'Test')
    fs.writeFileSync(path.join(repo, 'README.md'), 'hi\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-q', '-m', 'init')
  })

  afterEach(() => {
    fs.rmSync(repo, { recursive: true, force: true })
  })

  it('cuts the branch in a folder that mirrors it, and takes -2 on a collision', async () => {
    const first = await prepareJobWorktree(repo, 'pip/ws9-4-dock-tabs')
    expect(first).toEqual({
      id: 'pip-ws9-4-dock-tabs',
      branch: 'pip/ws9-4-dock-tabs',
      path: path.join(repo, '.claude', 'worktrees', 'pip-ws9-4-dock-tabs')
    })
    expect(git(first.path, 'branch', '--show-current')).toBe('pip/ws9-4-dock-tabs')

    const second = await prepareJobWorktree(repo, 'pip/ws9-4-dock-tabs')
    expect(second.branch).toBe('pip/ws9-4-dock-tabs-2')
    expect(second.id).toBe('pip-ws9-4-dock-tabs-2')

    // A branch left behind without its folder still counts as taken.
    git(repo, 'branch', 'orin/notes')
    expect((await prepareJobWorktree(repo, 'orin/notes')).branch).toBe('orin/notes-2')
  })

  it("picks a parked job's worktree back up, re-adding it when only the branch survived", async () => {
    const cut = await prepareJobWorktree(repo, 'pip/fix')
    fs.writeFileSync(path.join(cut.path, 'work.txt'), 'in progress\n')
    expect(await prepareJobWorktree(repo, 'pip/fix', cut.path)).toEqual(cut)
    expect(fs.existsSync(path.join(cut.path, 'work.txt'))).toBe(true)

    git(cut.path, 'add', '.')
    git(cut.path, 'commit', '-q', '-m', 'wip')
    fs.rmSync(cut.path, { recursive: true, force: true })
    const back = await prepareJobWorktree(repo, 'pip/fix', cut.path)
    expect(back).toEqual(cut)
    expect(git(back.path, 'log', '-1', '--format=%s')).toBe('wip')
  })

  it('is listed with the agent worktrees, so a project open keeps it', async () => {
    const cut = await prepareJobWorktree(repo, 'pip/ws9-4-dock-tabs')
    const listed = await listWorktrees(repo)
    expect(listed.map((w) => ({ id: w.id, branch: w.branch, path: w.path }))).toContainEqual({
      id: cut.id,
      branch: cut.branch,
      path: cut.path
    })
  })

  it('refuses a repo with no commits', async () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'squad-empty-'))
    try {
      git(empty, 'init', '-q')
      await expect(prepareJobWorktree(empty, 'pip/x')).rejects.toThrow(/no commits/)
    } finally {
      fs.rmSync(empty, { recursive: true, force: true })
    }
  })

  it('refuses a folder that is not a git repo, as a lasting failure', async () => {
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'squad-plain-'))
    try {
      await expect(prepareJobWorktree(plain, 'pip/x')).rejects.toBeInstanceOf(NotARepoError)
    } finally {
      fs.rmSync(plain, { recursive: true, force: true })
    }
  })
})

describe('prepareJobWorktree from a base (real repo)', () => {
  let repo: string

  beforeEach(() => {
    repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'squad-base-')))
    git(repo, 'init', '-q', '-b', 'main')
    git(repo, 'config', 'user.email', 'test@example.com')
    git(repo, 'config', 'user.name', 'Test')
    fs.writeFileSync(path.join(repo, 'README.md'), 'hi\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-q', '-m', 'init')
  })

  afterEach(() => {
    fs.rmSync(repo, { recursive: true, force: true })
  })

  it('cuts from the base, not whatever the main checkout is on', async () => {
    git(repo, 'switch', '-q', '-c', 'ws9/integration')
    fs.writeFileSync(path.join(repo, 'ws9.txt'), 'integration work\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-q', '-m', 'ws9 work')
    git(repo, 'switch', '-q', 'main')

    const cut = await prepareJobWorktree(repo, 'pip/ws9-4-tabs', undefined, 'ws9/integration')
    expect(git(cut.path, 'log', '-1', '--format=%s')).toBe('ws9 work')
  })

  it('refuses a base that is not a local branch', async () => {
    await expect(
      prepareJobWorktree(repo, 'pip/ws9-4-tabs', undefined, 'ws9/integration')
    ).rejects.toThrow(MissingBaseError)
  })
})
