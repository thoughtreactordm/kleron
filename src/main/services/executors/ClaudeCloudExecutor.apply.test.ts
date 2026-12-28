import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync } from 'child_process'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyClaudeBackgroundSession } from './ClaudeCloudExecutor'

let repo: string

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' })
}

function agentWorktree(name: string): string {
  const dir = path.join(repo, '.claude', 'worktrees', name)
  git(repo, 'worktree', 'add', '-q', '-b', name, dir)
  fs.writeFileSync(path.join(dir, `${name}.txt`), 'work\n')
  return dir
}

beforeEach(() => {
  repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-bg-apply-')))
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'config', 'user.email', 'test@example.com')
  git(repo, 'config', 'user.name', 'Test')
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'init')
})

afterEach(() => {
  fs.rmSync(repo, { recursive: true, force: true })
})

describe('applyClaudeBackgroundSession', () => {
  it("leaves another session's worktree alone and names it", async () => {
    const other = agentWorktree('agent-99999999')
    const before = git(repo, 'rev-parse', 'HEAD', 'agent-99999999')

    const result = await applyClaudeBackgroundSession({
      cwd: repo,
      remoteId: 'abcdef12',
      startedAtMs: 0
    })

    expect(result).toMatchObject({ applied: false, filesChanged: [] })
    expect(result.unmergedWork).toContain('agent-99999999')
    expect(git(repo, 'rev-parse', 'HEAD', 'agent-99999999')).toBe(before)
    expect(git(other, 'status', '--porcelain')).toContain('?? agent-99999999.txt')
  })

  it('does not mention worktrees from before the session started', async () => {
    agentWorktree('agent-99999999')

    const result = await applyClaudeBackgroundSession({
      cwd: repo,
      remoteId: 'abcdef12',
      startedAtMs: Date.now() + 60_000
    })

    expect(result.summary).toBe('No Claude session worktree to apply')
    expect(result.unmergedWork).toBeUndefined()
  })

  it('merges the worktree named after the session, even when another is newer', async () => {
    agentWorktree('agent-abcdef12')
    agentWorktree('agent-99999999')

    const result = await applyClaudeBackgroundSession({ cwd: repo, remoteId: 'abcdef12' })

    expect(result.applied).toBe(true)
    expect(result.unmergedWork).toBeUndefined()
    expect(git(repo, 'ls-files').trim()).toBe('agent-abcdef12.txt')
  })

  it('reports work the session committed itself when the merge conflicts', async () => {
    const own = agentWorktree('agent-abcdef12')
    git(own, 'add', '-A')
    git(own, 'commit', '-q', '-m', 'session work')
    fs.writeFileSync(path.join(repo, 'agent-abcdef12.txt'), 'mine\n')
    git(repo, 'add', 'agent-abcdef12.txt')
    git(repo, 'commit', '-q', '-m', 'my work')
    const before = git(repo, 'rev-parse', 'HEAD', 'agent-abcdef12')

    const result = await applyClaudeBackgroundSession({ cwd: repo, remoteId: 'abcdef12' })

    expect(result).toMatchObject({ applied: false, filesChanged: [] })
    expect(result.unmergedWork).toContain('could not merge agent-abcdef12')
    expect(git(repo, 'rev-parse', 'HEAD', 'agent-abcdef12')).toBe(before)
    expect(git(repo, 'status', '--porcelain', '--untracked-files=no')).toBe('')
  })

  it('reports work it could not commit instead of a merge', async () => {
    const own = agentWorktree('agent-abcdef12')
    const hook = path.join(repo, '.git', 'hooks', 'pre-commit')
    fs.mkdirSync(path.dirname(hook), { recursive: true })
    fs.writeFileSync(hook, '#!/bin/sh\necho lint failed >&2\nexit 1\n', { mode: 0o755 })

    const result = await applyClaudeBackgroundSession({ cwd: repo, remoteId: 'abcdef12' })

    expect(result).toMatchObject({ applied: false, filesChanged: ['agent-abcdef12.txt'] })
    expect(result.error).toContain('lint failed')
    expect(result.unmergedWork).toContain(own)
  })

  it('lists every file the session committed, and none when it changed nothing', async () => {
    fs.writeFileSync(path.join(repo, 'mine.txt'), 'mine\n')
    git(repo, 'add', 'mine.txt')
    git(repo, 'commit', '-q', '-m', 'my work')
    const own = path.join(repo, '.claude', 'worktrees', 'agent-abcdef12')
    git(repo, 'worktree', 'add', '-q', '-b', 'agent-abcdef12', own)
    const apply = (): ReturnType<typeof applyClaudeBackgroundSession> =>
      applyClaudeBackgroundSession({ cwd: repo, remoteId: 'abcdef12' })

    expect(await apply()).toMatchObject({ applied: false, filesChanged: [] })

    for (const name of ['one.txt', 'two.txt']) {
      fs.writeFileSync(path.join(own, name), 'work\n')
      git(own, 'add', name)
      git(own, 'commit', '-q', '-m', name)
    }
    expect(await apply()).toMatchObject({ applied: true, filesChanged: ['one.txt', 'two.txt'] })
  })
})
