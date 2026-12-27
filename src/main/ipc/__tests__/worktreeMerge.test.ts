// @vitest-environment node
import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync } from 'child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// worktree:merge end to end on real git: what the merge, the clean-up and the card automation do
// together. Only the card and preview services are stubbed.

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  onMerged: vi.fn(),
  onDiscarded: vi.fn()
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => h.handlers.set(channel, fn)
  }
}))
vi.mock('../../preview/PreviewSessionManager', () => ({
  getPreviewSessionManager: () => ({ stopByProjectRoot: async () => {} })
}))
vi.mock('../../services/TaskWorktreeService', () => ({
  handleWorktreeMerged: h.onMerged,
  handleWorktreeDiscarded: h.onDiscarded,
  mergeCommitMessageFor: async () => 'chore: card title'
}))

import { createWorktree, type WorktreeInfo } from '../../git/WorktreeService'
import { showOnlyFolder } from '../../services/__tests__/spaceFixtures'
import { registerWorktreeHandlers } from '../worktreeHandlers'

let repo: string
let wt: WorktreeInfo

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8' })
const write = (dir: string, file: string, content: string): void =>
  fs.writeFileSync(path.join(dir, file), content)
const merge = (): unknown =>
  h.handlers.get('worktree:merge')!({}, { branchName: wt.branch, worktreePath: wt.path })

describe('worktree:merge', { timeout: 20_000 }, () => {
  beforeEach(async () => {
    h.onMerged.mockReset()
    h.onDiscarded.mockReset()
    registerWorktreeHandlers()
    repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-wt-merge-')))
    git(repo, 'init', '-q', '-b', 'main')
    git(repo, 'config', 'user.email', 'test@example.com')
    git(repo, 'config', 'user.name', 'Test')
    write(repo, 'a.txt', 'one\n')
    write(repo, '.gitignore', '.claude/worktrees/\n')
    git(repo, 'add', '-A')
    git(repo, 'commit', '-qm', 'init')
    showOnlyFolder(repo)
    wt = await createWorktree({ projectPath: repo, agentLabel: 'claude', terminalId: 't1' })
  })

  afterEach(() => {
    showOnlyFolder(null)
    fs.rmSync(repo, { recursive: true, force: true })
  })

  it('merges everything, moves the card and removes the worktree', async () => {
    write(wt.path, 'a.txt', 'committed\n')
    git(wt.path, 'commit', '-qam', 'agent commit')
    write(wt.path, 'new.txt', 'new\n')

    expect(await merge()).toEqual({ success: true, merged: true })
    expect(git(repo, 'show', 'HEAD:a.txt')).toBe('committed\n')
    expect(git(repo, 'show', 'HEAD:new.txt')).toBe('new\n')
    expect(h.onMerged).toHaveBeenCalledExactlyOnceWith(repo, wt.id, false)
    expect(fs.existsSync(wt.path)).toBe(false)
  })

  it('keeps a file written between the merge and the clean-up, and reports it', async () => {
    write(wt.path, 'a.txt', 'agent\n')
    // Git runs this hook right after the merge, which is before the clean-up.
    const hook = path.join(repo, '.git', 'hooks', 'post-merge')
    fs.mkdirSync(path.dirname(hook), { recursive: true })
    write(
      path.dirname(hook),
      'post-merge',
      `#!/bin/sh\necho late > ".claude/worktrees/${wt.id}/late.txt"\n`
    )
    fs.chmodSync(hook, 0o755)

    expect(await merge()).toEqual({
      success: true,
      merged: true,
      kept: { reason: 'new-changes' }
    })
    expect(git(repo, 'show', 'HEAD:a.txt')).toBe('agent\n')
    expect(fs.readFileSync(path.join(wt.path, 'late.txt'), 'utf8')).toBe('late\n')
    expect(git(repo, 'branch', '--list', wt.branch).trim()).not.toBe('')
    expect(h.onMerged).toHaveBeenCalledWith(repo, wt.id, true)
    expect(h.onDiscarded).not.toHaveBeenCalled()
  })

  it('removes an untouched worktree without moving its card', async () => {
    expect(await merge()).toMatchObject({ success: true, merged: false })
    expect(h.onMerged).not.toHaveBeenCalled()
    expect(h.onDiscarded).toHaveBeenCalledTimes(1)
    expect(fs.existsSync(wt.path)).toBe(false)
  })

  it('leaves the card and worktree alone when the merge conflicts', async () => {
    write(wt.path, 'a.txt', 'agent\n')
    write(repo, 'a.txt', 'user\n')
    git(repo, 'commit', '-qam', 'user edit')

    expect(await merge()).toMatchObject({ success: false, merged: false, conflict: true })
    expect(h.onMerged).not.toHaveBeenCalled()
    expect(h.onDiscarded).not.toHaveBeenCalled()
    expect(fs.readFileSync(path.join(wt.path, 'a.txt'), 'utf8')).toBe('agent\n')
  })
})
