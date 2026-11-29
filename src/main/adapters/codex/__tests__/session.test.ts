import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../services/SettingsService', () => ({ settingsService: { get: () => false } }))
vi.mock('../../perTurnCliSession', () => ({ PerTurnCliSession: class {} }))

import { installSquadHooks } from '../../../familiar/squad/squadHooks'
import { codexChatSandboxArgs, codexGitWritableRoots } from '../session'

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

describe('codexChatSandboxArgs (chat.codexSandbox)', () => {
  it('bypasses the sandbox only while the setting is off', () => {
    expect(codexChatSandboxArgs(false)).toEqual(['--dangerously-bypass-approvals-and-sandbox'])
    expect(codexChatSandboxArgs(false, os.tmpdir())).toEqual([
      '--dangerously-bypass-approvals-and-sandbox'
    ])
  })

  it('uses -c config keys when sandboxed, which `codex exec resume` accepts too', () => {
    const args = codexChatSandboxArgs(true)
    expect(args).toEqual(['-c', 'sandbox_mode="workspace-write"', '-c', 'approval_policy="never"'])
    expect(args).not.toContain('--sandbox')
    expect(args.join(' ')).not.toContain('dangerously')
  })
})

describe('codexGitWritableRoots (WS11-10: git commit under workspace-write)', () => {
  let tmp: string
  let repo: string
  let wt: string

  beforeEach(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'codex roots-')))
    repo = path.join(tmp, 'repo')
    git(tmp, 'init', '-q', '-b', 'main', repo)
    git(repo, 'config', 'user.email', 'test@example.com')
    git(repo, 'config', 'user.name', 'Test')
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'init')
    wt = path.join(repo, '.claude', 'worktrees', 'one')
    git(repo, 'worktree', 'add', '-q', '-b', 'one', wt)
  })

  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }))

  it('opens the shared git dir in a main checkout', () => {
    expect(codexGitWritableRoots(repo)).toEqual([path.join(repo, '.git')])
  })

  it('opens the shared and the private git dir in a linked worktree', () => {
    expect(codexGitWritableRoots(wt)).toEqual([
      path.join(repo, '.git'),
      path.join(repo, '.git', 'worktrees', 'one')
    ])
  })

  it('passes the roots as a TOML array that keeps spaces in paths', () => {
    const args = codexChatSandboxArgs(true, wt)
    const roots = args[args.indexOf('-c', 4) + 1]
    expect(roots.startsWith('sandbox_workspace_write.writable_roots=')).toBe(true)
    expect(JSON.parse(roots.slice(roots.indexOf('=') + 1))).toEqual(codexGitWritableRoots(wt))
  })

  it('opens nothing in a squad worktree, whose git dir holds the pre-push hook', async () => {
    await installSquadHooks(wt, 'vivi')
    expect(codexGitWritableRoots(wt)).toEqual([])
    expect(codexChatSandboxArgs(true, wt)).toEqual(codexChatSandboxArgs(true))
  })

  it('opens nothing outside a checkout', () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'no-git-'))
    try {
      expect(codexGitWritableRoots(outside)).toEqual([])
      expect(codexGitWritableRoots(undefined)).toEqual([])
    } finally {
      fs.rmSync(outside, { recursive: true, force: true })
    }
  })
})
