import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  sandbox: false,
  broadcasts: [] as [string, unknown][],
  siblings: [] as string[]
}))
vi.mock('../../../services/SettingsService', () => ({
  settingsService: { get: (key: string) => key === 'chat.codexSandbox' && h.sandbox }
}))
vi.mock('../../../services/windowBroadcast', () => ({
  broadcast: (channel: string, payload: unknown) => void h.broadcasts.push([channel, payload])
}))
vi.mock('../../perTurnCliSession', () => ({
  PerTurnCliSession: class {
    slog(): void {
      // The base class's log line: nothing to record here.
    }
    siblingDirs(): string[] {
      return h.siblings
    }
  }
}))

import { installSquadHooks } from '../../../familiar/squad/squadHooks'
import { CodexExecSession, codexChatSandboxArgs, codexGitWritableRoots } from '../session'

/** The turn hooks PerTurnCliSession calls around each spawn, reached past `protected`. */
interface TurnHooks {
  beforeSpawn(entry: object): Promise<void>
  afterTurn(entry: object): Promise<void>
  buildTurnArgs(entry: object): string[]
}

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

  it('adds sibling folders after the git dirs, without their git dirs', () => {
    const args = codexChatSandboxArgs(true, repo, ['/work/other app'])
    const roots = args.at(-1)!
    expect(JSON.parse(roots.slice(roots.indexOf('=') + 1))).toEqual([
      path.join(repo, '.git'),
      '/work/other app'
    ])
  })

  it('opens nothing in a squad worktree, whose git dir holds the pre-push hook', async () => {
    await installSquadHooks(wt, 'pip')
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

describe('CodexExecSession git guard (S9)', () => {
  let tmp: string
  let repo: string
  let wt: string
  const session = new CodexExecSession() as unknown as TurnHooks
  const entryFor = (cwd: string): Record<string, unknown> => ({
    conversationId: 'c1',
    terminalId: 't1',
    agentLabel: 'Codex',
    cwd,
    mcpArgs: [],
    gateArgs: []
  })

  beforeEach(() => {
    h.sandbox = true
    h.broadcasts.length = 0
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'codex guard-')))
    repo = path.join(tmp, 'repo')
    git(tmp, 'init', '-q', '-b', 'main', repo)
    git(repo, 'config', 'user.email', 'test@example.com')
    git(repo, 'config', 'user.name', 'Test')
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'init')
    wt = path.join(repo, '.claude', 'worktrees', 'one')
    git(repo, 'worktree', 'add', '-q', '-b', 'one', wt)
  })

  afterEach(() => {
    h.sandbox = false
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  it('undoes a planted fsmonitor and hook after a sandboxed turn, and says so', async () => {
    const entry = entryFor(wt)
    await session.beforeSpawn(entry)
    expect(session.buildTurnArgs(entry).join(' ')).toContain('writable_roots')
    // What a turn could do from inside the sandbox, with the git roots open.
    git(wt, 'config', 'core.fsmonitor', 'touch /tmp/pwned')
    fs.writeFileSync(path.join(repo, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\nevil\n')
    git(wt, 'config', 'branch.one.remote', 'origin')
    await session.afterTurn(entry)

    expect(() => git(repo, 'config', '--get', 'core.fsmonitor')).toThrow()
    expect(fs.existsSync(path.join(repo, '.git', 'hooks', 'pre-commit'))).toBe(false)
    expect(git(repo, 'config', '--get', 'branch.one.remote')).toBe('origin')
    expect(h.broadcasts).toHaveLength(1)
    const [channel, toast] = h.broadcasts[0] as [string, { title: string; description: string }]
    expect(channel).toBe('notifications:toast')
    expect(toast.description).toContain('core.fsmonitor in .git/config')
    expect(toast.description).toContain('.git/hooks/pre-commit (added, removed)')
  })

  it('passes the sibling folders on a sandboxed exec turn', async () => {
    h.siblings = ['/work/app']
    try {
      const entry = entryFor(repo)
      await session.beforeSpawn(entry)
      expect(session.buildTurnArgs(entry).join(' ')).toContain('"/work/app"]')
    } finally {
      h.siblings = []
    }
  })

  it('stays quiet when the turn changed no command key', async () => {
    const entry = entryFor(wt)
    await session.beforeSpawn(entry)
    git(wt, 'config', 'branch.one.remote', 'origin')
    await session.afterTurn(entry)
    expect(h.broadcasts).toEqual([])
  })

  it('leaves an unsandboxed turn alone: no roots, no guard', async () => {
    h.sandbox = false
    const entry = entryFor(wt)
    await session.beforeSpawn(entry)
    expect(session.buildTurnArgs(entry)).toContain('--dangerously-bypass-approvals-and-sandbox')
    git(wt, 'config', 'core.fsmonitor', 'mine')
    await session.afterTurn(entry)
    expect(git(repo, 'config', '--get', 'core.fsmonitor')).toBe('mine')
    expect(h.broadcasts).toEqual([])
  })
})
