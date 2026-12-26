import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { landOnBase } from '../landJob'

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

function commit(cwd: string, file: string, text: string, message = file): void {
  fs.writeFileSync(path.join(cwd, file), text)
  git(cwd, 'add', '.')
  git(cwd, 'commit', '-q', '-m', message)
}

describe('landOnBase (real repo)', () => {
  let repo: string
  let job: string

  beforeEach(() => {
    repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'squad-land-')))
    git(repo, 'init', '-q', '-b', 'main')
    git(repo, 'config', 'user.email', 'test@example.com')
    git(repo, 'config', 'user.name', 'Test')
    git(repo, 'config', 'core.autocrlf', 'false')
    commit(repo, 'README.md', 'hi\n')
    git(repo, 'branch', 'ws9/integration')
    job = path.join(repo, '.wt', 'job')
    git(repo, 'worktree', 'add', '-q', '-b', 'pip/ws9-4-tabs', job, 'ws9/integration')
  })

  afterEach(() => {
    fs.rmSync(repo, { recursive: true, force: true })
  })

  const tip = (ref: string): string => git(repo, 'rev-parse', ref)

  it('moves a base nobody has checked out with update-ref', async () => {
    commit(job, 'tabs.ts', 'dock\n')
    expect(await landOnBase(job, 'pip/ws9-4-tabs', 'ws9/integration')).toEqual({
      ok: true,
      moved: true
    })
    expect(tip('ws9/integration')).toBe(tip('pip/ws9-4-tabs'))
  })

  it('fast-forwards a base checked out in the main checkout, files and all', async () => {
    git(repo, 'switch', '-q', 'ws9/integration')
    commit(job, 'tabs.ts', 'dock\n')
    expect((await landOnBase(job, 'pip/ws9-4-tabs', 'ws9/integration')).ok).toBe(true)
    expect(tip('ws9/integration')).toBe(tip('pip/ws9-4-tabs'))
    expect(fs.readFileSync(path.join(repo, 'tabs.ts'), 'utf8')).toBe('dock\n')
  })

  it('refuses to fast-forward over a change of yours in the checked-out base', async () => {
    git(repo, 'switch', '-q', 'ws9/integration')
    commit(job, 'README.md', 'from the job\n')
    fs.writeFileSync(path.join(repo, 'README.md'), 'mine, uncommitted\n')
    const before = tip('ws9/integration')
    const result = await landOnBase(job, 'pip/ws9-4-tabs', 'ws9/integration')
    expect(result).toMatchObject({ ok: false })
    expect(tip('ws9/integration')).toBe(before)
    expect(fs.readFileSync(path.join(repo, 'README.md'), 'utf8')).toBe('mine, uncommitted\n')
  })

  it('rebases onto a base that moved on, then fast-forwards it', async () => {
    commit(job, 'tabs.ts', 'dock\n')
    // Another card landed meanwhile.
    const other = path.join(repo, '.wt', 'other')
    git(repo, 'worktree', 'add', '-q', other, 'ws9/integration')
    commit(other, 'menu.ts', 'menu\n')
    git(repo, 'worktree', 'remove', other)

    expect((await landOnBase(job, 'pip/ws9-4-tabs', 'ws9/integration')).ok).toBe(true)
    const log = git(repo, 'log', '--format=%s', 'ws9/integration')
    expect(log.split('\n')).toEqual(['tabs.ts', 'menu.ts', 'README.md'])
    // No merge commits: a straight line.
    expect(git(repo, 'rev-list', '--merges', 'ws9/integration')).toBe('')
  })

  it('leaves a conflicting rebase aborted and the base where it was', async () => {
    commit(job, 'README.md', 'job\n')
    const other = path.join(repo, '.wt', 'other')
    git(repo, 'worktree', 'add', '-q', other, 'ws9/integration')
    commit(other, 'README.md', 'other\n')
    git(repo, 'worktree', 'remove', other)
    const before = tip('ws9/integration')
    const jobTip = tip('pip/ws9-4-tabs')

    const result = await landOnBase(job, 'pip/ws9-4-tabs', 'ws9/integration')
    expect(result).toMatchObject({ ok: false, reason: 'It conflicts with ws9/integration' })
    expect(tip('ws9/integration')).toBe(before)
    expect(tip('pip/ws9-4-tabs')).toBe(jobTip)
    expect(git(job, 'status', '--porcelain')).toBe('')
  })

  it('holds work left uncommitted', async () => {
    commit(job, 'tabs.ts', 'dock\n')
    fs.writeFileSync(path.join(job, 'tabs.ts'), 'dock, more\n')
    const before = tip('ws9/integration')
    expect(await landOnBase(job, 'pip/ws9-4-tabs', 'ws9/integration')).toMatchObject({
      ok: false,
      reason: 'It left uncommitted changes'
    })
    expect(tip('ws9/integration')).toBe(before)
  })

  it('has nothing to land when the job made no commits', async () => {
    expect(await landOnBase(job, 'pip/ws9-4-tabs', 'ws9/integration')).toEqual({
      ok: true,
      moved: false
    })
  })
})
