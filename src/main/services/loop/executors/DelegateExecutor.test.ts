import { describe, expect, it } from 'vitest'
import { LOOP_EXECUTOR_IDS } from '../../../../shared/loop'
import {
  DelegateJobService,
  type DelegateEmit,
  type DelegateRunner
} from '../../delegate/DelegateJobService'
import type { DelegateRunResult } from '../../delegate/runners'
import {
  DelegateExecutor,
  buildJudgePrompt,
  createDelegateExecutor,
  createOuroModelResolver,
  isJudgeExecution,
  parseJudgeVerdict
} from './DelegateExecutor'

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

describe('parseJudgeVerdict', () => {
  it('parses bare JSON, fenced JSON, and free-text verdict tokens', () => {
    expect(parseJudgeVerdict('{"verdict":"stop","reason":"tests still fail"}')).toEqual({
      verdict: 'stop',
      reason: 'tests still fail'
    })
    expect(parseJudgeVerdict('```json\n{"verdict":"continue","reason":"green"}\n```')).toEqual({
      verdict: 'continue',
      reason: 'green'
    })
    expect(parseJudgeVerdict('I recommend escalate because the scope grew.')).toEqual({
      verdict: 'escalate',
      reason: 'I recommend escalate because the scope grew.'
    })
    expect(parseJudgeVerdict('not a verdict at all')).toBeNull()
  })

  it('respects allowedVerdicts', () => {
    expect(
      parseJudgeVerdict('{"verdict":"escalate","reason":"x"}', ['continue', 'stop'])
    ).toBeNull()
    expect(parseJudgeVerdict('{"verdict":"stop","reason":"x"}', ['continue', 'stop'])).toEqual({
      verdict: 'stop',
      reason: 'x'
    })
  })
})

describe('isJudgeExecution / buildJudgePrompt', () => {
  it('detects judge mode from context flags or rubric', () => {
    expect(isJudgeExecution({ runId: 'r', nodeId: 'g', iteration: 0, prompt: 'x' })).toBe(false)
    expect(
      isJudgeExecution({
        runId: 'r',
        nodeId: 'g',
        iteration: 0,
        prompt: 'x',
        context: { role: 'judge' }
      })
    ).toBe(true)
    expect(
      isJudgeExecution({
        runId: 'r',
        nodeId: 'g',
        iteration: 0,
        prompt: 'x',
        context: { rubric: 'Stop when tests pass.' }
      })
    ).toBe(true)
  })

  it('embeds rubric + JSON contract for the judge prompt', () => {
    const prompt = buildJudgePrompt({
      runId: 'r',
      nodeId: 'g1',
      iteration: 1,
      prompt: 'Iteration 1 output looks messy.',
      context: {
        role: 'judge',
        rubric: 'Stop when the suite is green.',
        priorOutput: '2 failing tests'
      }
    })
    expect(prompt).toContain('"verdict":"continue"|"stop"|"escalate"')
    expect(prompt).toContain('Stop when the suite is green.')
    expect(prompt).toContain('Iteration 1 output looks messy.')
    expect(prompt).toContain('2 failing tests')
  })
})

describe('DelegateExecutor', () => {
  it('dispatches a cheap job through the queue into IterationRecord + ExecStatus', async () => {
    const jobs = new DelegateJobService(async (opts) =>
      ok(`ran:${opts.prompt}`, { costUsd: 0.002 })
    )
    const executor = createDelegateExecutor({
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
      nodeId: 'task-1',
      iteration: 0,
      prompt: 'summarize the diff',
      agentId: 'ollama:qwen3:8b',
      context: { priorOutput: 'diff body' }
    })

    expect(handle.executorId).toBe(LOOP_EXECUTOR_IDS.DELEGATE)
    expect(handle.remoteId).toMatch(/^dlg-/)

    const status = await executor.poll(handle)
    expect(status.status).toBe('done')
    expect(status.output).toContain('summarize the diff')
    expect(status.tokensUsed).toBe(12)
    expect(status.costUsd).toBe(0.002)

    const record = executor.getIterationRecord(handle.id)
    expect(record).toMatchObject({
      runId: 'run-1',
      nodeId: 'task-1',
      nodeKind: 'task',
      status: 'done',
      executorId: LOOP_EXECUTOR_IDS.DELEGATE
    })
    expect(record?.output).toContain('summarize the diff')
  })

  it('returns a structured continue|stop|escalate verdict for a guard rubric', async () => {
    const jobs = new DelegateJobService(async () =>
      ok('{"verdict":"stop","reason":"lint errors remain"}')
    )
    const executor = new DelegateExecutor({
      jobs,
      resolveModel: () => 'ollama:qwen3:8b',
      resolveCwd: () => '/tmp/project',
      emit: noopEmit,
      mintId: (() => {
        let n = 0
        return () => `jid-${++n}`
      })()
    })

    const handle = await executor.dispatch({
      runId: 'run-2',
      nodeId: 'guard-1',
      iteration: 2,
      prompt: 'Current state: 4 lint errors.',
      context: {
        role: 'judge',
        rubric: 'Stop when lint is clean; otherwise continue.',
        allowedVerdicts: ['continue', 'stop', 'escalate']
      }
    })

    const status = await executor.poll(handle)
    expect(status.status).toBe('done')
    expect(status.summary).toMatch(/^stop:/)

    const record = executor.getIterationRecord(handle.id)
    expect(record).toMatchObject({
      nodeKind: 'guard',
      status: 'done',
      verdict: 'stop',
      reason: 'lint errors remain'
    })
  })

  it('fails a judge turn when the response is not a usable verdict', async () => {
    const jobs = new DelegateJobService(async () => ok('shrug, looks fine?'))
    const executor = createDelegateExecutor({
      jobs,
      resolveModel: () => 'claude:haiku',
      resolveCwd: () => '/tmp/project',
      emit: noopEmit
    })

    const handle = await executor.dispatch({
      runId: 'run-3',
      nodeId: 'guard-2',
      iteration: 0,
      prompt: 'judge this',
      context: { judge: true, rubric: 'Be strict.' }
    })

    const status = await executor.poll(handle)
    expect(status.status).toBe('failed')
    expect(status.error).toMatch(/not a usable verdict/)
  })

  it('AbortSignal cancels an in-flight delegate job', async () => {
    const { runner, settle, calls } = deferredRunner()
    const jobs = new DelegateJobService(runner)
    const executor = createDelegateExecutor({
      jobs,
      resolveModel: () => 'ollama:qwen3:8b',
      resolveCwd: () => '/tmp/project',
      emit: noopEmit
    })
    const controller = new AbortController()

    const pending = executor.dispatch({
      runId: 'run-4',
      nodeId: 'task-2',
      iteration: 0,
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
    const executor = createDelegateExecutor({
      jobs,
      resolveModel: () => 'ollama:qwen3:8b',
      resolveCwd: () => '/tmp/project',
      emit: noopEmit,
      mintId: () => 'fixed'
    })

    const pending = executor.dispatch({
      runId: 'run-4b',
      nodeId: 'task-2b',
      iteration: 0,
      prompt: 'slow'
    })
    for (let i = 0; i < 20; i++) {
      const snaps = jobs.status('ouro-delegate-run-4b')
      if (Array.isArray(snaps) && snaps.length > 0 && snaps[0].status === 'running') break
      await Promise.resolve()
    }

    // Handle id is deterministic via mintId — cancel before the runner settles.
    const handleId = `${LOOP_EXECUTOR_IDS.DELEGATE}:run-4b:task-2b:0:fixed`
    await executor.cancel({ id: handleId, executorId: LOOP_EXECUTOR_IDS.DELEGATE })
    settle(0, fail('Delegate was cancelled.'))
    await pending

    const status = await executor.poll({ id: handleId, executorId: LOOP_EXECUTOR_IDS.DELEGATE })
    expect(status.status).toBe('cancelled')
  })

  it('fails fast when no delegate model can be resolved', async () => {
    const executor = createDelegateExecutor({
      jobs: new DelegateJobService(async () => ok('noop')),
      resolveModel: () => null,
      emit: noopEmit
    })
    const handle = await executor.dispatch({
      runId: 'run-5',
      nodeId: 'task-3',
      iteration: 0,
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
    const executor = createDelegateExecutor({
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
      nodeId: 'task-r',
      iteration: 0,
      prompt: 'summarize the notes',
      context: { files: ['notes.md'] }
    })

    expect(seen).toEqual([
      { explicit: undefined, prompt: 'summarize the notes', files: ['notes.md'] }
    ])
    expect(ids).toEqual(['ollama:qwen3:8b', 'claude:haiku'])
    expect((await executor.poll(handle)).output).toBe('escalated answer')
  })

  it('createOuroModelResolver pins a judge turn to ouro.judgeModel, else routes', async () => {
    const calls: Array<string | undefined> = []
    const resolve = createOuroModelResolver({
      judgeModel: () => ' claude:haiku ',
      resolve: async (o) => {
        calls.push(o.explicit)
        return o.explicit ?? 'ollama:routed'
      }
    })
    expect(await resolve(undefined, { judge: true, prompt: 'p' })).toBe('claude:haiku')
    expect(await resolve(undefined, { judge: false, prompt: 'p' })).toBe('ollama:routed')
    expect(await resolve('codex:x', { judge: true, prompt: 'p' })).toBe('codex:x')
    expect(calls).toEqual(['claude:haiku', undefined, 'codex:x'])
  })
})
