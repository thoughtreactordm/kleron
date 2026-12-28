import { describe, expect, it } from 'vitest'
import { EXECUTOR_IDS } from '../../../shared/executors'
import {
  DelegateJobService,
  type DelegateEmit,
  type DelegateRunner
} from '../delegate/DelegateJobService'
import type { DelegateRunResult } from '../delegate/runners'
import { DelegateExecutor, createDelegateModelResolver } from './DelegateExecutor'

const ok = (text: string, extras?: Partial<DelegateRunResult>): DelegateRunResult => ({
  success: true,
  text,
  model: 'qwen3:8b',
  inputTokens: 5,
  outputTokens: 7,
  durationMs: 12,
  ...extras
})

const fail = (error: string): DelegateRunResult => ({
  success: false,
  text: '',
  model: 'qwen3:8b',
  durationMs: 3,
  error
})

function deferredRunner(): {
  runner: DelegateRunner
  settle: (i: number, result: DelegateRunResult) => void
  calls: Array<{ id: string; prompt: string }>
} {
  const resolvers: Array<(r: DelegateRunResult) => void> = []
  const calls: Array<{ id: string; prompt: string }> = []
  const runner: DelegateRunner = (opts) => {
    calls.push({ id: opts.id, prompt: opts.prompt })
    return new Promise<DelegateRunResult>((resolve) => {
      resolvers.push(resolve)
    })
  }
  return {
    runner,
    settle: (i, result) => resolvers[i](result),
    calls
  }
}

const noopEmit: DelegateEmit = () => {}

describe('DelegateExecutor', () => {
  it('dispatches a cheap job through the queue into ExecStatus', async () => {
    const seen: Array<boolean | undefined> = []
    const jobs = new DelegateJobService(async (opts) => {
      seen.push(opts.writable)
      return ok(`ran:${opts.prompt}`, { costUsd: 0.002 })
    })
    const executor = new DelegateExecutor({
      jobs,
      resolveModel: () => 'ollama:qwen3:8b',
      resolveCwd: () => '/tmp/project',
      emit: noopEmit,
      mintId: (() => {
        let n = 0
        return () => `id-${++n}`
      })()
    })

    const handle = await executor.dispatch({
      runId: 'run-1',
      prompt: 'summarize the diff',
      agentId: 'ollama:qwen3:8b'
    })

    expect(handle.executorId).toBe(EXECUTOR_IDS.DELEGATE)
    expect(handle.remoteId).toMatch(/^dlg-/)

    const status = await executor.poll(handle)
    expect(status.status).toBe('done')
    expect(status.output).toContain('summarize the diff')
    expect(status.tokensUsed).toBe(12)
    expect(status.costUsd).toBe(0.002)
    expect(seen).toEqual([true])
  })

  it('AbortSignal cancels an in-flight delegate job', async () => {
    const { runner, settle, calls } = deferredRunner()
    const jobs = new DelegateJobService(runner)
    const executor = new DelegateExecutor({
      jobs,
      resolveModel: () => 'ollama:qwen3:8b',
      resolveCwd: () => '/tmp/project',
      emit: noopEmit
    })
    const controller = new AbortController()

    const pending = executor.dispatch({
      runId: 'run-4',
      prompt: 'slow work',
      signal: controller.signal
    })

    for (let i = 0; i < 20 && calls.length === 0; i++) await Promise.resolve()
    expect(calls).toHaveLength(1)

    controller.abort()
    // Deferred runner ignores AbortSignal — settle the cancelled result like a real runner would.
    settle(0, fail('Delegate was cancelled.'))

    const handle = await pending
    const status = await executor.poll(handle)
    expect(status.status).toBe('cancelled')
  })

  it('cancel() marks a completed-handle terminal state when still running', async () => {
    const { runner, settle } = deferredRunner()
    const jobs = new DelegateJobService(runner)
    const executor = new DelegateExecutor({
      jobs,
      resolveModel: () => 'ollama:qwen3:8b',
      resolveCwd: () => '/tmp/project',
      emit: noopEmit,
      mintId: () => 'fixed'
    })

    const pending = executor.dispatch({
      runId: 'run-4b',
      prompt: 'slow'
    })
    for (let i = 0; i < 20; i++) {
      const snaps = jobs.status('exec-delegate-run-4b')
      if (Array.isArray(snaps) && snaps.length > 0 && snaps[0].status === 'running') break
      await Promise.resolve()
    }

    // Handle id is deterministic via mintId — cancel before the runner settles.
    const handleId = `${EXECUTOR_IDS.DELEGATE}:run-4b:fixed`
    await executor.cancel({ id: handleId, executorId: EXECUTOR_IDS.DELEGATE })
    settle(0, fail('Delegate was cancelled.'))
    await pending

    const status = await executor.poll({ id: handleId, executorId: EXECUTOR_IDS.DELEGATE })
    expect(status.status).toBe('cancelled')
  })

  it('fails fast when no delegate model can be resolved', async () => {
    const executor = new DelegateExecutor({
      jobs: new DelegateJobService(async () => ok('noop')),
      resolveModel: () => null,
      resolveCwd: () => '',
      emit: noopEmit
    })
    const handle = await executor.dispatch({
      runId: 'run-5',
      prompt: 'hi'
    })
    expect((await executor.poll(handle)).status).toBe('failed')
    expect((await executor.poll(handle)).error).toMatch(/No delegate model/)
  })
})

describe('DelegateExecutor — routing (WS23-8)', () => {
  it('an omitted model resolves through the router, and a failed run escalates', async () => {
    const ids: string[] = []
    const jobs = new DelegateJobService(async (o) => {
      ids.push(o.id)
      return o.id === 'ollama:qwen3:8b' ? fail('timed out') : ok('escalated answer')
    })
    const seen: Array<{ explicit?: string; prompt: string; files?: string[] }> = []
    const executor = new DelegateExecutor({
      jobs,
      resolveModel: async (explicit, req) => {
        seen.push({ explicit, prompt: req.prompt, files: req.files })
        return {
          id: 'ollama:qwen3:8b',
          route: {
            model: 'ollama:qwen3:8b',
            tier: 'local',
            baseTier: 'local',
            source: 'heuristic',
            reasons: [],
            escalationPath: ['claude:haiku']
          },
          escalation: { model: 'claude:haiku', tier: 'cheap' }
        }
      },
      resolveCwd: () => '/tmp/project',
      emit: noopEmit
    })

    const handle = await executor.dispatch({
      runId: 'run-r',
      prompt: 'summarize the notes',
      context: { files: ['notes.md'] }
    })

    expect(seen).toEqual([
      { explicit: undefined, prompt: 'summarize the notes', files: ['notes.md'] }
    ])
    expect(ids).toEqual(['ollama:qwen3:8b', 'claude:haiku'])
    expect((await executor.poll(handle)).output).toBe('escalated answer')
  })

  it('createDelegateModelResolver passes an explicit id through, else routes', async () => {
    const calls: Array<string | undefined> = []
    const resolve = createDelegateModelResolver(async (o) => {
      calls.push(o.explicit)
      return o.explicit ?? 'ollama:routed'
    })
    expect(await resolve(' codex:x ', { prompt: 'p' })).toBe('codex:x')
    expect(await resolve(undefined, { prompt: 'p' })).toBe('ollama:routed')
    expect(await resolve('  ', { prompt: 'p' })).toBe('ollama:routed')
    expect(calls).toEqual(['codex:x', undefined, undefined])
  })
})
