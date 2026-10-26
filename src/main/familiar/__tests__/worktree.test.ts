import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { branchExists, createFamiliarGit } from '../worktree'

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

describe('Familiar worktree git (real repo)', () => {
  let repo: string

  beforeEach(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), 'familiar-wt-'))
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

  it('tells a missing branch from an existing one', async () => {
    expect(await branchExists(repo, 'main')).toBe(true)
    expect(await branchExists(repo, 'wt/familiar-nope')).toBe(false)
  })

  it("cuts a card's branch on the first run, then switches back to it", async () => {
    const familiarGit = createFamiliarGit()
    const wt = await familiarGit.ensureWorktree(repo)
    const base = await familiarGit.head(repo)

    await familiarGit.checkout(wt, 'wt/familiar-01card', base)
    expect(git(wt, 'branch', '--show-current')).toBe('wt/familiar-01card')

    git(wt, 'switch', '-q', '--detach')
    await familiarGit.checkout(wt, 'wt/familiar-01card', base)
    expect(git(wt, 'branch', '--show-current')).toBe('wt/familiar-01card')
  })

  it('releases a clean branch so the main checkout can switch to it, but not a dirty one', async () => {
    const familiarGit = createFamiliarGit()
    const wt = await familiarGit.ensureWorktree(repo)
    const base = await familiarGit.head(repo)
    const branch = 'wt/familiar-01card'
    await familiarGit.checkout(wt, branch, base)

    fs.writeFileSync(path.join(wt, 'wip.txt'), 'half done\n')
    await familiarGit.release(wt, branch)
    expect(git(wt, 'branch', '--show-current')).toBe(branch)

    fs.rmSync(path.join(wt, 'wip.txt'))
    await familiarGit.release(wt, branch)
    expect(git(wt, 'branch', '--show-current')).toBe('')
    git(repo, 'switch', '-q', branch)
    expect(git(repo, 'branch', '--show-current')).toBe(branch)
  })

  it('discards a branch that was never created without failing', async () => {
    const familiarGit = createFamiliarGit()
    const wt = await familiarGit.ensureWorktree(repo)
    await expect(familiarGit.discard(repo, wt, 'wt/familiar-never')).resolves.toBeUndefined()
  })
})
