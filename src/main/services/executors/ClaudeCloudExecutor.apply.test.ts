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
})
