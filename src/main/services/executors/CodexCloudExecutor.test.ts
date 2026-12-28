import { describe, expect, it, vi } from 'vitest'
import { EXECUTOR_IDS } from '../../../shared/executors'
import type { ExecutionRequest } from '../../../shared/executors'
import {
  CodexCloudExecutor,
  defaultResolveEnvId,
  isCodexQuotaExhaustion,
  mapCodexCloudStatus,
  parseCodexCloudTaskId,
  type CodexCloudApplyResult
} from './CodexCloudExecutor'
import type { CloudCliResult, CloudCliRunner } from './CloudCliExecutor'

function makeCli(handlers: {
  onExec?: (args: string[], cwd?: string) => CloudCliResult
  onList?: (args: string[], cwd?: string) => CloudCliResult
  onStatus?: (args: string[], cwd?: string) => CloudCliResult
  onApply?: (args: string[], cwd?: string) => CloudCliResult
}): CloudCliRunner & { calls: Array<{ args: string[]; cwd?: string }> } {
  const calls: Array<{ args: string[]; cwd?: string }> = []
  return {
    calls,
    async run(args, opts) {
      calls.push({ args: [...args], cwd: opts?.cwd })
      if (args[0] === 'cloud' && args[1] === 'exec') {
        return (
          handlers.onExec?.(args, opts?.cwd) ?? {
            stdout: 'https://chatgpt.com/codex/tasks/task_abc123\n',
            stderr: '',
            exitCode: 0
          }
        )
      }
      if (args[0] === 'cloud' && args[1] === 'list') {
        return (
          handlers.onList?.(args, opts?.cwd) ?? {
            stdout: JSON.stringify({
              tasks: [
                {
                  id: 'task_abc123',
                  url: 'https://chatgpt.com/codex/tasks/task_abc123',
                  title: 'Do the thing',
                  status: 'PENDING',
                  environment_id: 'env_1'
                }
              ],
              cursor: null
            }),
            stderr: '',
            exitCode: 0
          }
        )
      }
      if (args[0] === 'cloud' && args[1] === 'status') {
        return (
          handlers.onStatus?.(args, opts?.cwd) ?? {
            stdout: 'PENDING',
            stderr: '',
            exitCode: 0
          }
        )
      }
      if (args[0] === 'cloud' && args[1] === 'apply') {
        return (
          handlers.onApply?.(args, opts?.cwd) ?? {
            stdout: 'Applied task task_abc123\n',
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
    ...partial,
    context: partial.context !== undefined ? partial.context : { envId: 'env_1' }
  }
}

describe('parseCodexCloudTaskId', () => {
  it('parses the CLI success URL (last path segment)', () => {
    expect(parseCodexCloudTaskId('https://chatgpt.com/codex/tasks/task_abc123\n')).toBe(
      'task_abc123'
    )
  })

  it('parses Submitted as banner', () => {
    expect(parseCodexCloudTaskId('Submitted as task_deadbeef')).toBe('task_deadbeef')
  })

  it('parses JSON id', () => {
    expect(parseCodexCloudTaskId(JSON.stringify({ id: 'task_json' }))).toBe('task_json')
  })

  it('returns null when missing', () => {
    expect(parseCodexCloudTaskId('Error: no cloud environments are available')).toBeNull()
  })
})

describe('mapCodexCloudStatus', () => {
  it('maps LM-16 / CLI vendor states', () => {
    expect(mapCodexCloudStatus('PENDING')).toBe('pending')
    expect(mapCodexCloudStatus('READY')).toBe('done')
    expect(mapCodexCloudStatus('APPLIED')).toBe('done')
    expect(mapCodexCloudStatus('ERROR')).toBe('failed')
    expect(mapCodexCloudStatus(null)).toBe('pending')
  })
})

describe('isCodexQuotaExhaustion', () => {
  it('detects usage / rate-limit messages', () => {
    expect(isCodexQuotaExhaustion("You've hit your usage limit for Codex.")).toBe(true)
    expect(isCodexQuotaExhaustion('rate limit exceeded')).toBe(true)
    expect(isCodexQuotaExhaustion('Submit failed: bad env')).toBe(false)
  })
})

describe('CodexCloudExecutor', () => {
  it('dispatch returns promptly with a pending remote handle (does not block)', async () => {
    const cli = makeCli({})
    const apply = vi.fn(async (): Promise<CodexCloudApplyResult> => ({
      applied: false,
      filesChanged: []
    }))
    const executor = new CodexCloudExecutor({
      cli,
      apply,
      resolveCwd: () => '/proj',
      resolveEnvId: () => 'env_from_settings',
      mintId: () => 'fixed'
    })

    const handle = await executor.dispatch(execution())
    expect(handle.executorId).toBe(EXECUTOR_IDS.CODEX_CLOUD)
    expect(handle.remoteId).toBe('task_abc123')
    expect(handle.id).toContain(EXECUTOR_IDS.CODEX_CLOUD)

    const execCall = cli.calls.find((c) => c.args[0] === 'cloud' && c.args[1] === 'exec')
    expect(execCall?.args).toEqual(['cloud', 'exec', '--env', 'env_1', 'Do the thing'])
    expect(execCall?.cwd).toBe('/proj')

    const pending = await executor.poll(handle)
    expect(pending.status).toBe('pending')
    expect(apply).not.toHaveBeenCalled()
  })

  it('poll completes and applies locally when the task is READY', async () => {
    let listCalls = 0
    const cli = makeCli({
      onList: () => {
        listCalls += 1
        const status = listCalls === 1 ? 'PENDING' : 'READY'
        return {
          stdout: JSON.stringify({
            tasks: [
              {
                id: 'task_abc123',
                title: 'Do the thing',
                status,
                environment_id: 'env_1'
              }
            ]
          }),
          stderr: '',
          exitCode: 0
        }
      }
    })
    const apply = vi.fn(async (): Promise<CodexCloudApplyResult> => ({
      applied: true,
      filesChanged: ['src/foo.ts'],
      summary: 'Applied Codex Cloud task task_abc123'
    }))
    const executor = new CodexCloudExecutor({
      cli,
      apply,
      resolveCwd: () => '/proj',
      mintId: () => 'fixed'
    })

    const handle = await executor.dispatch(execution())
    expect((await executor.poll(handle)).status).toBe('pending')

    const done = await executor.poll(handle)
    expect(done.status).toBe('done')
    expect(done.filesChanged).toEqual(['src/foo.ts'])
    expect(apply).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenCalledWith(
      expect.objectContaining({
        cwd: '/proj',
        remoteId: 'task_abc123'
      })
    )

    await executor.poll(handle)
    expect(apply).toHaveBeenCalledTimes(1)

    const final = await executor.poll(handle)
    expect(final.status).toBe('done')
    expect(final.filesChanged).toEqual(['src/foo.ts'])
  })

  it('fails cleanly on quota exhaustion instead of hanging', async () => {
    const cli = makeCli({
      onExec: () => ({
        stdout: '',
        stderr: "You've hit your usage limit. Visit https://chatgpt.com/codex/settings/usage",
        exitCode: 1
      })
    })
    const executor = new CodexCloudExecutor({
      cli,
      resolveCwd: () => '/proj',
      mintId: () => 'fixed'
    })

    const handle = await executor.dispatch(execution())
    expect(handle.remoteId).toBeUndefined()
    const status = await executor.poll(handle)
    expect(status.status).toBe('failed')
    expect(status.error).toMatch(/quota exhausted \(notify\)/i)
  })

  it('fails with the quota message when the limit is hit while polling', async () => {
    const cli = makeCli({
      onList: () => ({ stdout: '', stderr: 'Error: usage limit reached', exitCode: 1 })
    })
    const executor = new CodexCloudExecutor({ cli, resolveCwd: () => '/proj' })
    const handle = await executor.dispatch(execution())

    const status = await executor.poll(handle)
    expect(status.status).toBe('failed')
    expect(status.error).toMatch(/quota exhausted.*usage limit reached/)
  })

  it('keeps following a task when a listed title mentions a rate limit', async () => {
    const cli = makeCli({
      onList: () => ({
        stdout: JSON.stringify({
          tasks: [
            { id: 'task_other', title: 'Add a rate limit to the API', status: 'READY' },
            { id: 'task_abc123', title: 'Do the thing', status: 'RUNNING' }
          ]
        }),
        stderr: '',
        exitCode: 0
      })
    })
    const executor = new CodexCloudExecutor({ cli, resolveCwd: () => '/proj' })
    const handle = await executor.dispatch(execution())

    expect(await executor.poll(handle)).toMatchObject({
      status: 'running',
      summary: 'Do the thing'
    })
  })

  it('fails when ENV_ID is missing', async () => {
    const cli = makeCli({})
    const executor = new CodexCloudExecutor({
      cli,
      resolveCwd: () => '/proj',
      resolveEnvId: () => null,
      mintId: () => 'fixed'
    })

    const handle = await executor.dispatch(
      execution({
        context: {}
      })
    )
    const status = await executor.poll(handle)
    expect(status.status).toBe('failed')
    expect(status.error).toMatch(/requires --env/i)
    expect(cli.calls.some((c) => c.args[1] === 'exec')).toBe(false)
  })

  it('cancel marks local handle cancelled without Claude stop verbs', async () => {
    const cli = makeCli({})
    const executor = new CodexCloudExecutor({
      cli,
      apply: async () => ({ applied: false, filesChanged: [] }),
      resolveCwd: () => '/proj',
      mintId: () => 'fixed'
    })

    const handle = await executor.dispatch(execution())
    await executor.cancel(handle)

    expect(cli.calls.some((c) => c.args[0] === 'stop')).toBe(false)
    expect(cli.calls.some((c) => c.args.includes('--bg'))).toBe(false)
    expect((await executor.poll(handle)).status).toBe('cancelled')
  })

  it('passes attempts/branch as Codex cloud flags only', async () => {
    const cli = makeCli({})
    const executor = new CodexCloudExecutor({
      cli,
      resolveCwd: () => '/proj',
      mintId: () => 'fixed'
    })

    await executor.dispatch(
      execution({
        context: {
          envId: 'env_1',
          attempts: 3,
          branch: 'feat/x'
        }
      })
    )

    const exec = cli.calls.find((c) => c.args[1] === 'exec')!
    expect(exec.args).toEqual([
      'cloud',
      'exec',
      '--env',
      'env_1',
      '--attempts',
      '3',
      '--branch',
      'feat/x',
      expect.stringContaining('Do the thing')
    ])
    // Never Claude verbs.
    expect(exec.args.join(' ')).not.toMatch(/--bg|agents|permission-mode/)
  })

  it('skips apply when vendor status is already APPLIED', async () => {
    const cli = makeCli({
      onList: () => ({
        stdout: JSON.stringify({
          tasks: [{ id: 'task_abc123', status: 'APPLIED', title: 'done' }]
        }),
        stderr: '',
        exitCode: 0
      })
    })
    const apply = vi.fn(async (): Promise<CodexCloudApplyResult> => ({
      applied: true,
      filesChanged: ['x.ts']
    }))
    const executor = new CodexCloudExecutor({
      cli,
      apply,
      resolveCwd: () => '/proj',
      mintId: () => 'fixed'
    })

    const handle = await executor.dispatch(execution())
    const status = await executor.poll(handle)
    expect(status.status).toBe('done')
    expect(apply).not.toHaveBeenCalled()
  })

  it('reads artifacts.codexCloudEnvId (not stale ouro.codexCloudEnvId) in defaultResolveEnvId', () => {
    const getSetting = vi.fn((key: string) =>
      key === 'artifacts.codexCloudEnvId' ? 'env_from_settings' : ''
    )
    expect(defaultResolveEnvId(getSetting)).toBe('env_from_settings')
    expect(getSetting).toHaveBeenCalledWith('artifacts.codexCloudEnvId')
    expect(getSetting).not.toHaveBeenCalledWith('ouro.codexCloudEnvId')
  })
})
