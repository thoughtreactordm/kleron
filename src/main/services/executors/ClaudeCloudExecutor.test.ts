import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync } from 'child_process'
import { describe, expect, it, vi } from 'vitest'
import { EXECUTOR_IDS } from '../../../shared/executors'
import type { ExecutionRequest } from '../../../shared/executors'
import {
  applyClaudeBackgroundSession,
  ClaudeCloudExecutor,
  mapClaudeAgentStatus,
  parseBackgroundSessionId,
  type ClaudeBgApplyResult
} from './ClaudeCloudExecutor'
import type { CloudCliResult, CloudCliRunner } from './CloudCliExecutor'

function makeCli(handlers: {
  onBg?: (args: string[], cwd?: string) => CloudCliResult
  onAgents?: (args: string[], cwd?: string) => CloudCliResult
  onStop?: (args: string[], cwd?: string) => CloudCliResult
}): CloudCliRunner & { calls: Array<{ args: string[]; cwd?: string }> } {
  const calls: Array<{ args: string[]; cwd?: string }> = []
  return {
    calls,
    async run(args, opts) {
      calls.push({ args: [...args], cwd: opts?.cwd })
      if (args[0] === '--bg') {
        return (
          handlers.onBg?.(args, opts?.cwd) ?? {
            stdout: 'backgrounded · abcdef12\n  claude attach abcdef12\n',
            stderr: '',
            exitCode: 0
          }
        )
      }
      if (args[0] === 'agents') {
        return (
          handlers.onAgents?.(args, opts?.cwd) ?? {
            stdout: JSON.stringify([
              {
                id: 'abcdef12',
                sessionId: 'abcdef12-0000-0000-0000-000000000001',
                kind: 'background',
                state: 'working',
                status: 'busy',
                name: 'test task',
                cwd: opts?.cwd ?? '/proj'
              }
            ]),
            stderr: '',
            exitCode: 0
          }
        )
      }
      if (args[0] === 'stop') {
        return (
          handlers.onStop?.(args, opts?.cwd) ?? {
            stdout: `stopped ${args[1]}`,
            stderr: '',
            exitCode: 0
          }
        )
      }
      return { stdout: '', stderr: `unexpected args: ${args.join(' ')}`, exitCode: 1 }
    }
  }
}

function execution(partial: Partial<ExecutionRequest> = {}): ExecutionRequest {
  return {
    runId: 'run-1',
    prompt: 'Do the thing',
    ...partial
  }
}

describe('parseBackgroundSessionId', () => {
  it('parses the live smoke banner shape', () => {
    const out = `Starting background service…
backgrounded · ebd0a8b9
  claude agents             list sessions
  claude attach ebd0a8b9    open in this terminal`
    expect(parseBackgroundSessionId(out)).toBe('ebd0a8b9')
  })

  it('falls back to attach line', () => {
    expect(parseBackgroundSessionId('claude attach deadbeef99\n')).toBe('deadbeef99')
  })

  it('returns null when missing', () => {
    expect(parseBackgroundSessionId('no session here')).toBeNull()
  })
})

describe('mapClaudeAgentStatus', () => {
  it('maps LM-16 vendor states', () => {
    expect(mapClaudeAgentStatus({ id: 'x', state: 'working' })).toBe('running')
    expect(mapClaudeAgentStatus({ id: 'x', state: 'blocked' })).toBe('running')
    expect(mapClaudeAgentStatus({ id: 'x', state: 'done' })).toBe('done')
    expect(mapClaudeAgentStatus({ id: 'x', state: 'failed' })).toBe('failed')
    expect(mapClaudeAgentStatus({ id: 'x', state: 'stopped' })).toBe('cancelled')
    expect(mapClaudeAgentStatus({ id: 'x', status: 'idle', state: 'idle' })).toBe('done')
    expect(mapClaudeAgentStatus(null)).toBe('pending')
  })
})

describe('ClaudeCloudExecutor', () => {
  it('dispatch returns promptly with a pending remote handle (does not block)', async () => {
    const cli = makeCli({})
    const apply = vi.fn(async (): Promise<ClaudeBgApplyResult> => ({
      applied: false,
      filesChanged: []
    }))
    const executor = new ClaudeCloudExecutor({
      cli,
      apply,
      resolveCwd: () => '/proj',
      mintId: () => 'fixed'
    })

    const handle = await executor.dispatch(execution())
    expect(handle.executorId).toBe(EXECUTOR_IDS.CLAUDE_CLOUD)
    expect(handle.remoteId).toBe('abcdef12')
    expect(handle.id).toContain(EXECUTOR_IDS.CLAUDE_CLOUD)

    const bgCall = cli.calls.find((c) => c.args[0] === '--bg')
    expect(bgCall?.args).toEqual(['--bg', '--permission-mode', 'bypassPermissions', 'Do the thing'])
    expect(bgCall?.cwd).toBe('/proj')

    // First poll while working → pending/running (runtime parks awaiting-remote).
    const pending = await executor.poll(handle)
    expect(pending.status).toBe('running')
    expect(apply).not.toHaveBeenCalled()
  })

  it('poll completes and applies locally when the session is done', async () => {
    let agentsCalls = 0
    const cli = makeCli({
      onAgents: () => {
        agentsCalls += 1
        const state = agentsCalls === 1 ? 'working' : 'done'
        return {
          stdout: JSON.stringify([
            {
              id: 'abcdef12',
              sessionId: 'abcdef12-0000-0000-0000-000000000001',
              kind: 'background',
              state,
              name: 'Do the thing',
              cwd: '/proj'
            }
          ]),
          stderr: '',
          exitCode: 0
        }
      }
    })
    const apply = vi.fn(async (): Promise<ClaudeBgApplyResult> => ({
      applied: true,
      filesChanged: ['src/foo.ts'],
      summary: 'Merged Claude background worktree branch agent/abcdef12'
    }))
    const executor = new ClaudeCloudExecutor({
      cli,
      apply,
      resolveCwd: () => '/proj',
      mintId: () => 'fixed'
    })

    const handle = await executor.dispatch(execution())
    expect((await executor.poll(handle)).status).toBe('running')

    const done = await executor.poll(handle)
    expect(done.status).toBe('done')
    expect(done.filesChanged).toEqual(['src/foo.ts'])
    expect(done.summary).toContain('Merged')
    expect(apply).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenCalledWith(
      expect.objectContaining({
        cwd: '/proj',
        remoteId: 'abcdef12',
        sessionId: 'abcdef12-0000-0000-0000-000000000001'
      })
    )

    // Second done poll must not re-apply.
    await executor.poll(handle)
    expect(apply).toHaveBeenCalledTimes(1)

    const final = await executor.poll(handle)
    expect(final.status).toBe('done')
    expect(final.filesChanged).toEqual(['src/foo.ts'])
  })

  it('cancel stops the background session', async () => {
    const cli = makeCli({})
    const executor = new ClaudeCloudExecutor({
      cli,
      apply: async () => ({ applied: false, filesChanged: [] }),
      resolveCwd: () => '/proj',
      mintId: () => 'fixed'
    })

    const handle = await executor.dispatch(execution())
    await executor.cancel(handle)

    expect(cli.calls.some((c) => c.args[0] === 'stop' && c.args[1] === 'abcdef12')).toBe(true)
    expect((await executor.poll(handle)).status).toBe('cancelled')
  })

  it('fails dispatch when --bg output has no session id', async () => {
    const cli = makeCli({
      onBg: () => ({ stdout: 'something went wrong', stderr: 'boom', exitCode: 1 })
    })
    const executor = new ClaudeCloudExecutor({
      cli,
      resolveCwd: () => '/proj',
      mintId: () => 'fixed'
    })

    const handle = await executor.dispatch(execution())
    expect(handle.remoteId).toBeUndefined()
    const status = await executor.poll(handle)
    expect(status.status).toBe('failed')
    expect(status.error).toMatch(/boom|something went wrong|exit/i)
  })

  it('passes model and effort as Claude flags only (positional prompt)', async () => {
    const cli = makeCli({})
    const executor = new ClaudeCloudExecutor({
      cli,
      resolveCwd: () => '/proj',
      mintId: () => 'fixed'
    })

    await executor.dispatch(
      execution({
        agentId: 'claude-opus-4.8',
        effort: 'high'
      })
    )

    const bg = cli.calls.find((c) => c.args[0] === '--bg')!
    expect(bg.args).toContain('--model')
    expect(bg.args).toContain('claude-opus-4-8')
    expect(bg.args).toContain('--effort')
    expect(bg.args).toContain('high')
    expect(bg.args.at(-1)).toContain('Do the thing')
    expect(bg.args).not.toContain('-p')
    expect(bg.args).not.toContain('--print')
    // Never Codex verbs.
    expect(bg.args.join(' ')).not.toMatch(/cloud exec|cloud apply|cloud list/)
  })

  it('hard-fails when apply cannot merge files that changed', async () => {
    const cli = makeCli({
      onAgents: () => ({
        stdout: JSON.stringify([
          { id: 'abcdef12', kind: 'background', state: 'done', name: 'x', cwd: '/proj' }
        ]),
        stderr: '',
        exitCode: 0
      })
    })
    const executor = new ClaudeCloudExecutor({
      cli,
      apply: async () => ({
        applied: false,
        filesChanged: ['conflict.ts'],
        error: 'Merge conflicts detected'
      }),
      resolveCwd: () => '/proj',
      mintId: () => 'fixed'
    })

    const handle = await executor.dispatch(execution())
    const status = await executor.poll(handle)
    expect(status.status).toBe('failed')
    expect(status.error).toMatch(/conflict/i)
  })

  it('dispatch fails cleanly on usage-limit exhaustion instead of hanging', async () => {
    const cli = makeCli({
      onBg: () => ({
        stdout: '',
        stderr: 'Claude usage limit reached. Your limit resets at 7pm.',
        exitCode: 1
      })
    })
    const executor = new ClaudeCloudExecutor({
      cli,
      resolveCwd: () => '/proj',
      mintId: () => 'fixed'
    })

    const handle = await executor.dispatch(execution())
    expect(handle.remoteId).toBeUndefined()
    const status = await executor.poll(handle)
    expect(status.status).toBe('failed')
    expect(status.error).toMatch(/usage limit reached \(notify\)/i)
  })

  it('poll fails cleanly when the agents list reports usage-limit exhaustion', async () => {
    const cli = makeCli({
      onAgents: () => ({
        stdout: '',
        stderr: "You've hit your rate limit — try again later.",
        exitCode: 1
      })
    })
    const executor = new ClaudeCloudExecutor({
      cli,
      resolveCwd: () => '/proj',
      mintId: () => 'fixed'
    })

    const handle = await executor.dispatch(execution())
    const status = await executor.poll(handle)
    expect(status.status).toBe('failed')
    expect(status.error).toMatch(/usage limit reached \(notify\)/i)
  })
})

describe('applyClaudeBackgroundSession', () => {
  it('merges the work without a worktree nested in the session worktree', async () => {
    const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-bg-')))
    const git = (cwd: string, ...args: string[]): string =>
      execFileSync('git', args, { cwd, encoding: 'utf8' })
    try {
      git(repo, 'init', '-q', '-b', 'main')
      git(repo, 'config', 'user.email', 'test@example.com')
      git(repo, 'config', 'user.name', 'Test')
      git(repo, 'commit', '-q', '--allow-empty', '-m', 'init')
      const session = path.join(repo, '.claude', 'worktrees', 'agent-abcdef12')
      git(repo, 'worktree', 'add', '-q', '-b', 'agent', session)
      git(session, 'worktree', 'add', '-q', '-b', 'inner', path.join(session, 'inner'))
      fs.writeFileSync(path.join(session, 'new.txt'), 'new\n')

      const result = await applyClaudeBackgroundSession({ cwd: repo, remoteId: 'abcdef12' })

      expect(result.applied).toBe(true)
      expect(git(repo, 'ls-files').trim()).toBe('new.txt')
    } finally {
      fs.rmSync(repo, { recursive: true, force: true })
    }
  })
})
