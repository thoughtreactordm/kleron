import { describe, expect, it, vi } from 'vitest'
import type {
  ExecHandle,
  ExecStatus,
  Executor,
  GuardSpec,
  LoopRun,
  NodeExecution
} from '../../../shared/loop'
import {
  createGuardEngine,
  mapJudgeVerdict,
  predicateTripped,
  type GuardEvalContext
} from './GuardEngine'
import { createExecutorRegistry } from './executors/ExecutorRegistry'

function makeRun(overrides: Partial<LoopRun['state']> & { startedAt?: string } = {}): LoopRun {
  const { startedAt, ...statePatch } = overrides
  return {
    id: 'run-1',
    graphId: 'g-1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    startedAt: startedAt ?? '2026-01-01T00:00:00.000Z',
    state: {
      status: 'running',
      iteration: 0,
      budgetSpent: { tokens: 0, costUsd: 0, wallClockMs: 0 },
      activeNodeId: 'guard',
      ...statePatch
    }
  }
}

function createJudgeExecutor(
  response: { verdict: string; reason: string } | { fail: string }
): Executor & { dispatches: NodeExecution[]; getIterationRecord: (id: string) => null } {
  const dispatches: NodeExecution[] = []
  return {
    id: 'delegate',
    dispatches,
    getIterationRecord: () => null,
    async dispatch(execution: NodeExecution): Promise<ExecHandle> {
      dispatches.push(execution)
      return { id: `h-${dispatches.length}`, executorId: 'delegate' }
    },
    async poll(handle: ExecHandle): Promise<ExecStatus> {
      if ('fail' in response) {
        return { handleId: handle.id, status: 'failed', error: response.fail }
      }
      return {
        handleId: handle.id,
        status: 'done',
        summary: `${response.verdict}: ${response.reason}`,
        output: JSON.stringify(response),
        tokensUsed: 12,
        costUsd: 0.002
      }
    },
    async cancel(): Promise<void> {
      /* no-op */
    }
  }
}

describe('predicateTripped', () => {
  const state = {
    status: 'running' as const,
    iteration: 3,
    budgetSpent: { tokens: 100, costUsd: 1.5, wallClockMs: 0 },
    activeNodeId: 't'
  }

  it('evaluates iterations / budgets / exitCode / regex / filesChanged', () => {
    expect(predicateTripped({ kind: 'iterations', max: 3 }, state, {}, Date.now)).toBe(true)
    expect(predicateTripped({ kind: 'tokenBudget', max: 100 }, state, {}, Date.now)).toBe(true)
    expect(predicateTripped({ kind: 'costUsd', max: 1.5 }, state, {}, Date.now)).toBe(true)
    expect(
      predicateTripped({ kind: 'exitCode', equals: 1 }, state, { lastExitCode: 1 }, Date.now)
    ).toBe(true)
    expect(
      predicateTripped(
        { kind: 'regex', pattern: 'FAIL' },
        state,
        { lastOutput: 'tests FAIL' },
        Date.now
      )
    ).toBe(true)
    expect(
      predicateTripped(
        { kind: 'filesChanged', max: 1 },
        state,
        { lastFilesChanged: ['a.ts', 'b.ts'] },
        Date.now
      )
    ).toBe(true)
  })

  it('evaluates testsPass and lintErrors from runtime context', () => {
    expect(predicateTripped({ kind: 'testsPass' }, state, {}, Date.now)).toBe(false)
    expect(predicateTripped({ kind: 'testsPass' }, state, { testsPass: false }, Date.now)).toBe(
      true
    )
    expect(predicateTripped({ kind: 'testsPass' }, state, { testsPass: true }, Date.now)).toBe(
      false
    )
    expect(predicateTripped({ kind: 'lintErrors', max: 0 }, state, {}, Date.now)).toBe(false)
    expect(
      predicateTripped({ kind: 'lintErrors', max: 0 }, state, { lintErrorCount: 2 }, Date.now)
    ).toBe(true)
    expect(
      predicateTripped({ kind: 'lintErrors', max: 5 }, state, { lintErrorCount: 2 }, Date.now)
    ).toBe(false)
  })

  it('evaluates wallClock against startedAt', () => {
    const now = (): number => 10_000
    expect(
      predicateTripped(
        { kind: 'wallClock', maxMs: 5000 },
        state,
        {},
        now,
        new Date(0).toISOString()
      )
    ).toBe(true)
    expect(
      predicateTripped(
        { kind: 'wallClock', maxMs: 5000 },
        state,
        {},
        now,
        new Date(8000).toISOString()
      )
    ).toBe(false)
  })
})

describe('mapJudgeVerdict', () => {
  const guard: GuardSpec = { deterministic: [], onTrigger: 'pause', message: 'halt' }

  it('maps continue / stop / escalate', () => {
    expect(mapJudgeVerdict('continue', 'green', guard)).toMatchObject({
      triggered: false,
      action: 'continue',
      judgeVerdict: 'continue'
    })
    expect(mapJudgeVerdict('stop', 'still red', guard)).toMatchObject({
      triggered: true,
      action: 'pause',
      reason: 'halt — still red',
      judgeVerdict: 'stop'
    })
    expect(
      mapJudgeVerdict('escalate', 'needs bigger model', {
        ...guard,
        escalateToExecutorId: 'local-agent'
      })
    ).toMatchObject({
      triggered: true,
      action: 'escalate',
      escalateToExecutorId: 'local-agent',
      judgeVerdict: 'escalate'
    })
  })

  it('forces pause when onTrigger is continue but judge says stop', () => {
    expect(mapJudgeVerdict('stop', 'no', { deterministic: [], onTrigger: 'continue' }).action).toBe(
      'pause'
    )
  })
})

describe('GuardEngine.evaluate', () => {
  it('pauses with a recorded reason when a deterministic predicate trips', async () => {
    const registry = createExecutorRegistry()
    const engine = createGuardEngine({ executors: registry })
    const guard: GuardSpec = {
      deterministic: [{ kind: 'iterations', max: 2, label: 'cap' }],
      onTrigger: 'pause',
      message: 'iteration cap hit'
    }

    const result = await engine.evaluate({
      runId: 'run-1',
      nodeId: 'guard',
      iteration: 2,
      guard,
      run: makeRun({ iteration: 2 }),
      ctx: {}
    })

    expect(result).toMatchObject({
      triggered: true,
      action: 'pause',
      reason: 'iteration cap hit',
      trippedPredicate: { kind: 'iterations', max: 2, label: 'cap' }
    })
  })

  it('short-circuits before the judge when a predicate trips', async () => {
    const registry = createExecutorRegistry()
    const judge = createJudgeExecutor({ verdict: 'continue', reason: 'should not run' })
    registry.register(judge)
    const engine = createGuardEngine({ executors: registry })

    await engine.evaluate({
      runId: 'run-1',
      nodeId: 'guard',
      iteration: 5,
      guard: {
        deterministic: [{ kind: 'iterations', max: 1 }],
        onTrigger: 'pause',
        judge: { model: 'ollama:qwen3:8b', rubric: 'stop if red' }
      },
      run: makeRun({ iteration: 5 }),
      ctx: {}
    })

    expect(judge.dispatches).toHaveLength(0)
  })

  it('pauses with a recorded reason on a stop judge verdict', async () => {
    const registry = createExecutorRegistry()
    const judge = createJudgeExecutor({ verdict: 'stop', reason: 'tests still failing' })
    registry.register(judge)
    const engine = createGuardEngine({ executors: registry, sleep: async () => undefined })

    const result = await engine.evaluate({
      runId: 'run-1',
      nodeId: 'guard',
      iteration: 0,
      guard: {
        deterministic: [],
        onTrigger: 'pause',
        judge: { model: 'ollama:qwen3:8b', rubric: 'Stop when tests fail.' }
      },
      run: makeRun(),
      ctx: { lastOutput: 'FAIL src/foo.test.ts' } satisfies GuardEvalContext
    })

    expect(result).toMatchObject({
      triggered: true,
      action: 'pause',
      judgeVerdict: 'stop',
      reason: 'tests still failing',
      tokensUsed: 12
    })
    expect(judge.dispatches).toHaveLength(1)
    expect(judge.dispatches[0].context).toMatchObject({
      role: 'judge',
      rubric: 'Stop when tests fail.',
      priorOutput: 'FAIL src/foo.test.ts'
    })
  })

  it('continues when the judge returns continue', async () => {
    const registry = createExecutorRegistry()
    registry.register(createJudgeExecutor({ verdict: 'continue', reason: 'all green' }))
    const engine = createGuardEngine({ executors: registry, sleep: async () => undefined })

    const result = await engine.evaluate({
      runId: 'run-1',
      nodeId: 'guard',
      iteration: 0,
      guard: {
        deterministic: [],
        onTrigger: 'pause',
        judge: { model: 'ollama:qwen3:8b', rubric: 'go' }
      },
      run: makeRun(),
      ctx: {}
    })

    expect(result).toMatchObject({
      triggered: false,
      action: 'continue',
      judgeVerdict: 'continue',
      reason: 'all green'
    })
  })

  it('pauses when the judge executor is missing or fails', async () => {
    const empty = createGuardEngine({ executors: createExecutorRegistry() })
    const missing = await empty.evaluate({
      runId: 'run-1',
      nodeId: 'guard',
      iteration: 0,
      guard: {
        deterministic: [],
        onTrigger: 'pause',
        judge: { model: 'ollama:qwen3:8b', rubric: 'x' }
      },
      run: makeRun(),
      ctx: {}
    })
    expect(missing).toMatchObject({ triggered: true, action: 'pause' })
    expect(missing.reason).toMatch(/unavailable/i)

    const registry = createExecutorRegistry()
    registry.register(createJudgeExecutor({ fail: 'delegate down' }))
    const engine = createGuardEngine({ executors: registry, sleep: async () => undefined })
    const failed = await engine.evaluate({
      runId: 'run-1',
      nodeId: 'guard',
      iteration: 0,
      guard: {
        deterministic: [],
        onTrigger: 'pause',
        judge: { model: 'ollama:qwen3:8b', rubric: 'x' }
      },
      run: makeRun(),
      ctx: {}
    })
    expect(failed).toMatchObject({
      triggered: true,
      action: 'pause',
      reason: 'delegate down'
    })
  })

  it('honours AbortSignal during judge poll', async () => {
    const registry = createExecutorRegistry()
    const polls = vi.fn(
      async (handle: ExecHandle): Promise<ExecStatus> => ({
        handleId: handle.id,
        status: 'pending'
      })
    )
    registry.register({
      id: 'delegate',
      async dispatch(): Promise<ExecHandle> {
        return { id: 'h1', executorId: 'delegate' }
      },
      poll: polls,
      async cancel(): Promise<void> {
        /* no-op */
      }
    })
    const engine = createGuardEngine({
      executors: registry,
      sleep: async (_ms, signal) => {
        if (signal?.aborted) throw new Error('aborted')
      },
      maxJudgePolls: 3
    })
    const abort = new AbortController()
    abort.abort()

    const result = await engine.evaluate({
      runId: 'run-1',
      nodeId: 'guard',
      iteration: 0,
      guard: {
        deterministic: [],
        onTrigger: 'pause',
        judge: { model: 'ollama:qwen3:8b', rubric: 'x' }
      },
      run: makeRun(),
      ctx: {},
      signal: abort.signal
    })

    expect(result.action).toBe('pause')
    expect(result.reason).toMatch(/cancel|abort/i)
  })
})
