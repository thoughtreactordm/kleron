import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync, spawnSync } from 'child_process'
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

  it('merges work the session committed itself', async () => {
    const own = agentWorktree('agent-abcdef12')
    git(own, 'add', '-A')
    git(own, 'commit', '-q', '-m', 'session work')

    const result = await applyClaudeBackgroundSession({ cwd: repo, remoteId: 'abcdef12' })

    expect(result).toMatchObject({ applied: true, filesChanged: ['agent-abcdef12.txt'] })
    expect(result.unmergedWork).toBeUndefined()
  })

  it.each([
    ['with a reason', 'echo "lint failed" >&2\nexit 1\n', 'lint failed'],
    ['silently', 'exit 1\n', 'commit hook may have rejected it']
  ])('merges nothing when a hook refuses the commit %s', async (_name, script, reason) => {
    const own = agentWorktree('agent-abcdef12')
    git(own, 'add', '-A')
    git(own, 'commit', '-q', '-m', 'session work')
    fs.writeFileSync(path.join(own, 'late.txt'), 'late\n')
    const hook = path.join(repo, '.git', 'hooks', 'pre-commit')
    fs.mkdirSync(path.dirname(hook), { recursive: true })
    fs.writeFileSync(hook, `#!/bin/sh\n${script}`)
    fs.chmodSync(hook, 0o755)
    const before = git(repo, 'rev-parse', 'HEAD', 'agent-abcdef12')

    const result = await applyClaudeBackgroundSession({ cwd: repo, remoteId: 'abcdef12' })

    expect(result).toMatchObject({ applied: false, filesChanged: ['late.txt'] })
    expect(result.error).toContain(reason)
    expect(result.unmergedWork).toContain(own)
    expect(result.unmergedWork).toContain(reason)
    expect(git(repo, 'rev-parse', 'HEAD', 'agent-abcdef12')).toBe(before)
    expect(git(own, 'status', '--porcelain')).toBe('?? late.txt\n')
  })

  it.each([
    ['git merge --continue', ['merge', 'theirs']],
    ['git cherry-pick --continue', ['cherry-pick', 'theirs']],
    ['git rebase --continue', ['rebase', 'theirs']],
    ['git bisect reset', ['bisect', 'start', 'HEAD', 'HEAD~2']],
    [
      'git rebase --continue',
      ['-c', 'sequence.editor=sed -i.bak -e "1s/^pick/edit/"', 'rebase', '-i', 'HEAD~2']
    ]
  ])('merges nothing until %s after git %j', async (command, args) => {
    const own = agentWorktree('agent-abcdef12')
    git(own, 'add', '-A')
    git(own, 'commit', '-q', '-m', 'session work')
    git(own, 'commit', '-q', '--allow-empty', '-m', 'more session work')
    git(repo, 'checkout', '-q', '-b', 'theirs')
    fs.writeFileSync(path.join(repo, 'agent-abcdef12.txt'), 'theirs\n')
    git(repo, 'add', 'agent-abcdef12.txt')
    git(repo, 'commit', '-q', '-m', 'their work')
    git(repo, 'checkout', '-q', 'main')
    spawnSync('git', args, { cwd: own })
    const state = (): string =>
      git(repo, 'for-each-ref') + git(own, 'rev-parse', 'HEAD') + git(own, 'status', '--porcelain')
    const before = state()

    const result = await applyClaudeBackgroundSession({ cwd: repo, remoteId: 'abcdef12' })

    expect(result.applied).toBe(false)
    expect(result.unmergedWork).toContain(own)
    expect(result.unmergedWork).toContain(command)
    expect(state()).toBe(before)
  })

  it("leaves the checkout's own changes alone when the folder is not a worktree", async () => {
    fs.mkdirSync(path.join(repo, '.claude', 'worktrees', 'agent-abcdef12'), { recursive: true })
    fs.writeFileSync(path.join(repo, 'mine.txt'), 'old\n')
    git(repo, 'add', 'mine.txt')
    git(repo, 'commit', '-q', '-m', 'my file')
    fs.writeFileSync(path.join(repo, 'mine.txt'), 'unsaved\n')
    const before = git(repo, 'rev-parse', 'HEAD')

    const result = await applyClaudeBackgroundSession({ cwd: repo, remoteId: 'abcdef12' })

    expect(result.summary).toBe('No Claude session worktree to apply')
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(before)
    expect(git(repo, 'status', '--porcelain')).toBe(' M mine.txt\n')
  })

  describe('on a detached HEAD', () => {
    let own: string

    beforeEach(() => {
      own = agentWorktree('agent-abcdef12')
      fs.rmSync(path.join(own, 'agent-abcdef12.txt'))
      git(own, 'checkout', '-q', '--detach')
    })

    function commitWork(): void {
      fs.writeFileSync(path.join(own, 'work.txt'), 'work\n')
      git(own, 'add', '-A')
      git(own, 'commit', '-q', '-m', 'session work')
    }

    it.each([
      ['new commits', false, []],
      ['new commits and uncommitted changes', true, ['late.txt']]
    ])('says how to keep %s, and merges nothing', async (_name, dirty, filesChanged) => {
      commitWork()
      if (dirty) fs.writeFileSync(path.join(own, 'late.txt'), 'late\n')
      const before = git(repo, 'for-each-ref')

      const result = await applyClaudeBackgroundSession({ cwd: repo, remoteId: 'abcdef12' })

      expect(result).toMatchObject({ applied: false, filesChanged })
      expect(result.summary).not.toContain('no local changes')
      expect(result.unmergedWork).toContain(own)
      expect(git(repo, 'for-each-ref')).toBe(before)
      const commit = git(own, 'rev-parse', '--short', 'HEAD').trim()
      expect(result.unmergedWork).toContain(`git branch <name> ${commit}`)

      git(repo, 'branch', 'kept', commit)
      const kept = git(repo, 'ls-tree', '--name-only', 'kept').trim().split('\n')
      expect(kept).toEqual([...filesChanged, 'work.txt'])
    })

    it('has nothing to report without new commits', async () => {
      const result = await applyClaudeBackgroundSession({ cwd: repo, remoteId: 'abcdef12' })

      expect(result).toMatchObject({ applied: false, filesChanged: [] })
      expect(result.summary).toBe('Session worktree had no local changes')
      expect(result.unmergedWork).toBeUndefined()
    })

    it('has nothing to report once its commits are in the checkout', async () => {
      commitWork()
      git(repo, 'merge', '-q', git(own, 'rev-parse', 'HEAD').trim())

      const result = await applyClaudeBackgroundSession({ cwd: repo, remoteId: 'abcdef12' })

      expect(result.summary).toBe('Session worktree had no local changes')
      expect(result.unmergedWork).toBeUndefined()
    })

    it('says so when git cannot compare it with the checkout', async () => {
      commitWork()
      git(repo, 'symbolic-ref', 'HEAD', 'refs/heads/not-born')

      const result = await applyClaudeBackgroundSession({ cwd: repo, remoteId: 'abcdef12' })

      expect(result.applied).toBe(false)
      expect(result.summary).not.toContain('no local changes')
      expect(result.unmergedWork).toContain(own)
      expect(result.unmergedWork).toContain('could not tell whether it has new commits')
    })
  })
})
