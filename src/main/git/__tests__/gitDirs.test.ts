import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { gitDirsOf } from '../gitDirs'

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

describe('gitDirsOf', () => {
  let tmp: string
  let repo: string
  let wt: string

  beforeEach(() => {
    // A space in the path, like the user's own ("Web Dev").
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'git dirs-')))
    repo = path.join(tmp, 'repo')
    git(tmp, 'init', '-q', '-b', 'main', repo)
    // CI runners have no global git identity, so commit needs a local one
    git(repo, 'config', 'user.email', 'test@example.com')
    git(repo, 'config', 'user.name', 'Test')
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'init')
    wt = path.join(repo, '.claude', 'worktrees', 'one')
    git(repo, 'worktree', 'add', '-q', '-b', 'one', wt)
  })

  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }))

  it('gives a main checkout one git dir', () => {
    const dot = path.join(repo, '.git')
    expect(gitDirsOf(repo)).toEqual({ root: repo, gitDir: dot, commonDir: dot })
  })

  it('gives a linked worktree its private git dir and the shared one, as git does', () => {
    const dirs = gitDirsOf(wt)
    expect(dirs).toEqual({
      root: wt,
      gitDir: path.resolve(wt, git(wt, 'rev-parse', '--git-dir')),
      commonDir: path.resolve(wt, git(wt, 'rev-parse', '--git-common-dir'))
    })
    expect(dirs?.gitDir).toBe(path.join(repo, '.git', 'worktrees', 'one'))
  })

  it('walks up from a subfolder', () => {
    const sub = path.join(wt, 'src', 'deep')
    fs.mkdirSync(sub, { recursive: true })
    expect(gitDirsOf(sub)?.root).toBe(wt)
  })

  it('is null outside a checkout, for no cwd, and for a .git file without a gitdir line', () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'no-git-'))
    try {
      expect(gitDirsOf(outside)).toBeNull()
      fs.writeFileSync(path.join(outside, '.git'), 'not a pointer\n')
      expect(gitDirsOf(outside)).toBeNull()
    } finally {
      fs.rmSync(outside, { recursive: true, force: true })
    }
    expect(gitDirsOf(undefined)).toBeNull()
  })
})
