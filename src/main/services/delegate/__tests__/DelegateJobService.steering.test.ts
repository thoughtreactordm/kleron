import { resolve } from 'path'
import { describe, expect, it } from 'vitest'
import {
  DelegateJobService,
  type DelegateJobRecord,
  type DelegateRunner
} from '../DelegateJobService'
import type { DelegateGatesFn } from '../steering/gateScheduler'
import { resolveSteering } from '../steering/policy'
import type { DelegateRunResult } from '../runners'
import type { SteeringGate } from '../../../../shared/delegate/steering'

// Verifies steered jobs carry their plan to the record, run post-write gates, and compute
// firstPass from perf + gates rather than job success alone.

const runnerReturning =
  (result: DelegateRunResult): DelegateRunner =>
  async () =>
    result

const writeResult = (over: Partial<DelegateRunResult> = {}): DelegateRunResult => ({
  success: true,
  text: 'written',
  model: 'ollama:qwen4:35b-a3b-q4_K_M',
  durationMs: 10,
  writtenFiles: ['src/a.ts'],
  perf: { calls: 2, doneReason: 'stop' },
  ...over
})

const patchPlan = resolveSteering({
  prompt: 'edit src/a.ts',
  needs: ['write'],
  jobKind: 'patch',
  model: 'ollama:qwen4:35b-a3b-q4_K_M',
  allowBash: false
})

const giving =
  (gate: SteeringGate): DelegateGatesFn =>
  async ({ jobs }) =>
    new Map(jobs.map((j) => [j.jobId, [gate]]))
const passGates = giving({ name: 'test', passed: true, summary: 'passed' })
const failGates = giving({ name: 'test', passed: false, summary: '1 failure(s): expected 1 got 2' })

function collect(): { records: DelegateJobRecord[]; onFinished: (r: DelegateJobRecord) => void } {
  const records: DelegateJobRecord[] = []
  return { records, onFinished: (r) => records.push(r) }
}

describe('DelegateJobService steering (Wave 1, A5)', () => {
  it('writable + passing gates → firstPass true, gates and plan on the record', async () => {
    const { records, onFinished } = collect()
    const seen: string[][] = []
    const checked: [string, boolean][] = []
    const svc = new DelegateJobService(runnerReturning(writeResult()), onFinished, undefined, {
      run: (args) => {
        seen.push(args.jobs[0].writes.map((w) => w.path))
        return passGates(args)
      },
      onVerdict: (id, { firstPass }) => checked.push([id, firstPass])
    })
    const jobId = svc.start({
      conversationId: 'c1',
      emit: () => {},
      model: 'ollama:qwen4:35b-a3b-q4_K_M',
      prompt: 'edit src/a.ts',
      writable: true,
      steering: patchPlan
    })
    const result = await svc.await('c1', jobId, 5, true)
    expect(result?.firstPass).toBe(true)
    expect(result?.gates).toMatchObject([{ name: 'test', passed: true, summary: 'passed' }])
    expect(result?.checksPending).toBeUndefined()
    expect(result?.steering?.jobKind).toBe('patch')
    expect(seen).toEqual([[resolve('src/a.ts')]])
    expect(records).toHaveLength(1)
    expect(records[0].params.steering?.jobKind).toBe('patch')
    // The row is written when the model is done; the verdict follows.
    expect(records[0].firstPass).toBeUndefined()
    expect(checked).toEqual([[jobId, true]])
  })

  it('writable + a job that reports OK but fails gates → firstPass false (E5)', async () => {
    const svc = new DelegateJobService(runnerReturning(writeResult()), undefined, undefined, {
      run: failGates
    })
    const jobId = svc.start({
      conversationId: 'c1',
      emit: () => {},
      model: 'ollama:qwen4:35b-a3b-q4_K_M',
      prompt: 'edit src/a.ts',
      writable: true,
      steering: patchPlan
    })
    const result = await svc.await('c1', jobId, 5, true)
    expect(result?.success).toBe(true)
    expect(result?.firstPass).toBe(false)
    expect(result?.gates?.[0].passed).toBe(false)
  })

  it('writable + length-cap stop → never first-pass even with green gates', async () => {
    const svc = new DelegateJobService(
      runnerReturning(writeResult({ perf: { calls: 3, doneReason: 'length' } })),
      undefined,
      undefined,
      { run: passGates }
    )
    const jobId = svc.start({
      conversationId: 'c1',
      emit: () => {},
      model: 'ollama:qwen4:35b-a3b-q4_K_M',
      prompt: 'edit src/a.ts',
      writable: true,
      steering: patchPlan
    })
    expect((await svc.await('c1', jobId, 5, true))?.firstPass).toBe(false)
  })

  it('writable with no gates machinery → honest not-run gate, firstPass false', async () => {
    const svc = new DelegateJobService(runnerReturning(writeResult()))
    const jobId = svc.start({
      conversationId: 'c1',
      emit: () => {},
      model: 'ollama:qwen4:35b-a3b-q4_K_M',
      prompt: 'edit src/a.ts',
      writable: true,
      steering: patchPlan
    })
    const result = await svc.await('c1', jobId, 5, true)
    expect(result?.gates?.[0].passed).toBe(false)
    expect(result?.gates?.[0].summary).toMatch(/not configured/)
    expect(result?.firstPass).toBe(false)
  })

  it('a throwing gates fn surfaces in the gate and leaves first-pass open', async () => {
    const svc = new DelegateJobService(runnerReturning(writeResult()), undefined, undefined, {
      run: async () => {
        throw new Error('runner exploded')
      }
    })
    const jobId = svc.start({
      conversationId: 'c1',
      emit: () => {},
      model: 'ollama:qwen4:35b-a3b-q4_K_M',
      prompt: 'edit src/a.ts',
      writable: true,
      steering: patchPlan
    })
    const result = await svc.await('c1', jobId, 5, true)
    expect(result?.gates?.[0].summary).toMatch(/could not run: runner exploded/)
    expect(result?.gates?.[0]).toMatchObject({ passed: false, unclear: true })
    expect(result?.firstPass).toBeUndefined()
  })

  it('read-only steered digest: no first-pass verdict at all, no gates run', async () => {
    const digestPlan = resolveSteering({
      prompt: 'what does this emit?',
      jobKind: 'digest',
      model: 'ollama:qwen4:35b-a3b-q4_K_M',
      allowBash: false
    })
    let gatesCalls = 0
    const svc = new DelegateJobService(
      runnerReturning({
        success: true,
        text: 'answer',
        model: 'ollama:qwen4:35b-a3b-q4_K_M',
        durationMs: 5,
        perf: { calls: 1, doneReason: 'stop' }
      }),
      undefined,
      undefined,
      {
        run: (args) => {
          gatesCalls++
          return passGates(args)
        }
      }
    )
    const jobId = svc.start({
      conversationId: 'c1',
      emit: () => {},
      model: 'ollama:qwen4:35b-a3b-q4_K_M',
      prompt: 'what does this emit?',
      toolless: true,
      steering: digestPlan
    })
    const result = await svc.await('c1', jobId, 5, true)
    expect(result?.firstPass).toBeUndefined()
    expect(result?.gates).toBeUndefined()
    expect(gatesCalls).toBe(0)
  })

  it('read-only steered review that ran long also says nothing about first pass', async () => {
    const reviewPlan = resolveSteering({
      prompt: 'adversarial review of this patch',
      jobKind: 'review',
      model: 'ollama:qwen4:35b-a3b-q4_K_M',
      allowBash: false
    })
    const svc = new DelegateJobService(runnerReturning(writeResult({ writtenFiles: [] })))
    const jobId = svc.start({
      conversationId: 'c1',
      emit: () => {},
      model: 'ollama:qwen4:35b-a3b-q4_K_M',
      prompt: 'adversarial review of this patch',
      toolless: true,
      steering: reviewPlan
    })
    const result = await svc.await('c1', jobId, 5, true)
    expect(result?.firstPass).toBeUndefined()
  })

  it('unsteered jobs carry no steering fields (byte-identical behaviour)', async () => {
    const svc = new DelegateJobService(runnerReturning(writeResult()))
    const jobId = svc.start({
      conversationId: 'c1',
      emit: () => {},
      model: 'ollama:qwen4:35b-a3b-q4_K_M',
      prompt: 'edit src/a.ts',
      writable: true
    })
    const result = await svc.await('c1', jobId, 5, true)
    expect(result?.firstPass).toBeUndefined()
    expect(result?.gates).toBeUndefined()
    expect(result?.steering).toBeUndefined()
  })

  it('forwards the plan tool surface and clauses to the runner', async () => {
    let seen: { toolless?: boolean; disallowBash?: boolean; steeringClauses?: readonly string[] } =
      {}
    const runner: DelegateRunner = async (opts) => {
      seen = opts
      return writeResult()
    }
    const svc = new DelegateJobService(runner, undefined, undefined, { run: passGates })
    const jobId = svc.start({
      conversationId: 'c1',
      emit: () => {},
      model: 'ollama:qwen4:35b-a3b-q4_K_M',
      prompt: 'edit src/a.ts',
      writable: true,
      toolless: patchPlan.toolless,
      disallowBash: patchPlan.disallowBash,
      steering: patchPlan
    })
    await svc.await('c1', jobId)
    expect(seen.disallowBash).toBe(true)
    expect(seen.steeringClauses).toEqual(patchPlan.clauses)
  })

  it('forwards caller runtime and steering runtime as separate layers', async () => {
    let seen: { runtime?: unknown; steeringRuntime?: unknown } = {}
    const runner: DelegateRunner = async (opts) => {
      seen = opts
      return writeResult()
    }
    const svc = new DelegateJobService(runner, undefined, undefined, { run: passGates })
    const jobId = svc.start({
      conversationId: 'c1',
      emit: () => {},
      model: 'ollama:qwen4:35b-a3b-q4_K_M',
      prompt: 'edit src/a.ts',
      writable: true,
      runtime: { think: 'on' },
      steering: patchPlan
    })
    await svc.await('c1', jobId)
    expect(seen.runtime).toEqual({ think: 'on' })
    expect(seen.steeringRuntime).toEqual(patchPlan.runtime)
  })

  it('forwards the plan micro-spec to the runner', async () => {
    const greenfieldPlan = resolveSteering({
      prompt: 'Write src/widget.dom.test.ts covering the panel',
      needs: ['write'],
      jobKind: 'greenfield',
      targetExists: false,
      mountTsExists: true,
      model: 'ollama:qwen4:35b-a3b-q4_K_M',
      allowBash: false
    })
    expect(greenfieldPlan.microSpec).toBe('kleron-tests')
    let seen: { microSpec?: unknown } = {}
    const runner: DelegateRunner = async (opts) => {
      seen = opts
      return writeResult()
    }
    const svc = new DelegateJobService(runner, undefined, undefined, { run: passGates })
    const jobId = svc.start({
      conversationId: 'c1',
      emit: () => {},
      model: 'ollama:qwen4:35b-a3b-q4_K_M',
      prompt: 'Write src/widget.dom.test.ts covering the panel',
      writable: true,
      steering: greenfieldPlan
    })
    await svc.await('c1', jobId)
    expect(seen.microSpec).toBe('kleron-tests')
  })

  it('counts reworks: a rework of a rework, or a second rework, spends the budget', async () => {
    const svc = new DelegateJobService(runnerReturning(writeResult({ writtenFiles: [] })))
    const first = svc.start({
      conversationId: 'c1',
      emit: () => {},
      model: 'ollama:m',
      prompt: 'edit src/a.ts'
    })
    expect(svc.reworkBudgetSpent('c1', first)).toBe(false)
    expect(svc.reworkBudgetSpent('c1', 'dlg-unknown')).toBe(false)

    const rework = svc.start({
      conversationId: 'c1',
      emit: () => {},
      model: 'ollama:m',
      prompt: 'fix src/a.ts',
      call: { reworkOf: first }
    })
    await svc.await('c1', rework)
    // `first` already has its one rework; `rework` was itself a rework.
    expect(svc.reworkBudgetSpent('c1', first)).toBe(true)
    expect(svc.reworkBudgetSpent('c1', rework)).toBe(true)

    const plain = svc.start({
      conversationId: 'c1',
      emit: () => {},
      model: 'ollama:m',
      prompt: 'summarize'
    })
    await svc.await('c1', plain)
    expect(svc.reworkBudgetSpent('c1', plain)).toBe(false)

    // Clearing the conversation resets the budget.
    svc.clearConversation('c1')
    expect(svc.reworkBudgetSpent('c1', first)).toBe(false)
    expect(svc.reworkBudgetSpent('c1', rework)).toBe(false)
  })

  it('keeps one chat out of another, and remembers a rework after its job is trimmed', async () => {
    const svc = new DelegateJobService(runnerReturning(writeResult({ writtenFiles: [] })))
    const run = async (conversationId: string, reworkOf?: string): Promise<string> => {
      const jobId = svc.start({
        conversationId,
        emit: () => {},
        model: 'ollama:m',
        prompt: 'edit src/a.ts',
        ...(reworkOf && { call: { reworkOf } })
      })
      await svc.await(conversationId, jobId)
      return jobId
    }
    const first = await run('c1')
    await run('c1', first)
    expect(svc.reworkBudgetSpent('c2', first)).toBe(false)
    await run('c2', first)
    svc.clearConversation('c2')
    expect(svc.reworkBudgetSpent('c2', first)).toBe(false)
    expect(svc.reworkBudgetSpent('c1', first)).toBe(true)

    for (let i = 0; i < 25; i++) await run('c1')
    expect(svc.status('c1', first)).toBeNull()
    expect(svc.reworkBudgetSpent('c1', first)).toBe(true)
  })

  it('checks still run and judge a write job when steering is off (stripped plan)', async () => {
    const stripped = resolveSteering({
      prompt: 'edit src/a.ts',
      needs: ['write'],
      jobKind: 'patch',
      model: 'ollama:qwen4:35b-a3b-q4_K_M',
      allowBash: false,
      steeringEnabled: false
    })
    expect(stripped.clauses).toEqual([])
    expect(stripped.runtime).toBeUndefined()
    const svc = new DelegateJobService(runnerReturning(writeResult()), undefined, undefined, {
      run: passGates
    })
    const jobId = svc.start({
      conversationId: 'c1',
      emit: () => {},
      model: 'ollama:qwen4:35b-a3b-q4_K_M',
      prompt: 'edit src/a.ts',
      writable: true,
      steering: stripped
    })
    const result = await svc.await('c1', jobId, 5, true)
    expect(result?.gates).toEqual([expect.objectContaining({ passed: true })])
    expect(result?.firstPass).toBe(true)
  })

  it('reports passing checks apart from first pass, which also counts calls', async () => {
    const verdicts: unknown[] = []
    const svc = new DelegateJobService(
      runnerReturning(writeResult({ perf: { calls: 9, doneReason: 'stop' } })),
      undefined,
      undefined,
      { run: passGates, onVerdict: (_id, verdict) => verdicts.push(verdict) }
    )
    const jobId = svc.start({
      conversationId: 'c1',
      emit: () => {},
      model: 'ollama:qwen4:35b-a3b-q4_K_M',
      prompt: 'edit src/a.ts',
      writable: true,
      steering: patchPlan
    })
    await svc.await('c1', jobId, 5, true)
    expect(verdicts).toEqual([{ firstPass: false, checksPassed: true }])
  })

  it('keeps the steering plan out of job snapshots, which agents and widgets read', async () => {
    const svc = new DelegateJobService(runnerReturning(writeResult()), undefined, undefined, {
      run: passGates
    })
    const jobId = svc.start({
      conversationId: 'c1',
      emit: () => {},
      model: 'ollama:qwen4:35b-a3b-q4_K_M',
      prompt: 'edit src/a.ts',
      writable: true,
      steering: patchPlan
    })
    expect(svc.status('c1', jobId)).toMatchObject({ status: 'running' })
    expect(svc.status('c1', jobId)).not.toHaveProperty('steering')
    await svc.await('c1', jobId, 5, true)
    const job = svc.status('c1', jobId)
    expect(job).toMatchObject({ firstPass: true, writtenFiles: ['src/a.ts'] })
    expect(job).not.toHaveProperty('steering')
  })
})
