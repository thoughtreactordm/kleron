import { describe, expect, it } from 'vitest'
import {
  DelegateJobService,
  type DelegateJobRecord,
  type DelegateRunner
} from '../DelegateJobService'
import { resolveSteering } from '../steering/policy'
import type { DelegateRunResult } from '../runners'
import type { SteeringGate } from '../../../../shared/delegate/steering'

// Steered jobs (Wave 1): the plan rides params → record, post-write gates run
// before settle, and firstPass is computed from perf + gates — never from
// job success alone (A5/E5).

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

const passGates = async (): Promise<SteeringGate[]> => [
  { name: 'test', passed: true, summary: 'passed' }
]
const failGates = async (): Promise<SteeringGate[]> => [
  { name: 'test', passed: false, summary: '1 failure(s): expected 1 got 2' }
]

function collect(): { records: DelegateJobRecord[]; onFinished: (r: DelegateJobRecord) => void } {
  const records: DelegateJobRecord[] = []
  return { records, onFinished: (r) => records.push(r) }
}

describe('DelegateJobService steering (Wave 1, A5)', () => {
  it('writable + passing gates → firstPass true, gates and plan on the record', async () => {
    const { records, onFinished } = collect()
    const seen: string[][] = []
    const svc = new DelegateJobService(
      runnerReturning(writeResult()),
      onFinished,
      undefined,
      async ({ writtenFiles }) => {
        seen.push(writtenFiles)
        return passGates()
      }
    )
    const jobId = svc.start({
      conversationId: 'c1',
      emit: () => {},
      model: 'ollama:qwen4:35b-a3b-q4_K_M',
      prompt: 'edit src/a.ts',
      writable: true,
      steering: patchPlan
    })
    const result = await svc.await('c1', jobId)
    expect(result?.firstPass).toBe(true)
    expect(result?.gates).toEqual([{ name: 'test', passed: true, summary: 'passed' }])
    expect(result?.steering?.jobKind).toBe('patch')
    expect(seen).toEqual([['src/a.ts']])
    expect(records).toHaveLength(1)
    expect(records[0].params.steering?.jobKind).toBe('patch')
    expect(records[0].firstPass).toBe(true)
    expect(records[0].gates).toHaveLength(1)
  })

  it('writable + a job that reports OK but fails gates → firstPass false (E5)', async () => {
    const svc = new DelegateJobService(
      runnerReturning(writeResult()),
      undefined,
      undefined,
      failGates
    )
    const jobId = svc.start({
      conversationId: 'c1',
      emit: () => {},
      model: 'ollama:qwen4:35b-a3b-q4_K_M',
      prompt: 'edit src/a.ts',
      writable: true,
      steering: patchPlan
    })
    const result = await svc.await('c1', jobId)
    expect(result?.success).toBe(true)
    expect(result?.firstPass).toBe(false)
    expect(result?.gates?.[0].passed).toBe(false)
  })

  it('writable + length-cap stop → never first-pass even with green gates', async () => {
    const svc = new DelegateJobService(
      runnerReturning(writeResult({ perf: { calls: 3, doneReason: 'length' } })),
      undefined,
      undefined,
      passGates
    )
    const jobId = svc.start({
      conversationId: 'c1',
      emit: () => {},
      model: 'ollama:qwen4:35b-a3b-q4_K_M',
      prompt: 'edit src/a.ts',
      writable: true,
      steering: patchPlan
    })
    expect((await svc.await('c1', jobId))?.firstPass).toBe(false)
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
    const result = await svc.await('c1', jobId)
    expect(result?.gates?.[0].passed).toBe(false)
    expect(result?.gates?.[0].summary).toMatch(/not configured/)
    expect(result?.firstPass).toBe(false)
  })

  it('a throwing gates fn surfaces as a failed gate, not a swallowed error', async () => {
    const svc = new DelegateJobService(
      runnerReturning(writeResult()),
      undefined,
      undefined,
      async () => {
        throw new Error('runner exploded')
      }
    )
    const jobId = svc.start({
      conversationId: 'c1',
      emit: () => {},
      model: 'ollama:qwen4:35b-a3b-q4_K_M',
      prompt: 'edit src/a.ts',
      writable: true,
      steering: patchPlan
    })
    const result = await svc.await('c1', jobId)
    expect(result?.gates?.[0].summary).toMatch(/gate run failed: runner exploded/)
    expect(result?.firstPass).toBe(false)
  })

  it('read-only steered digest: first-pass from perf alone, no gates run', async () => {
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
      async () => {
        gatesCalls++
        return passGates()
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
    const result = await svc.await('c1', jobId)
    expect(result?.firstPass).toBe(true)
    expect(result?.gates).toBeUndefined()
    expect(gatesCalls).toBe(0)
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
    const result = await svc.await('c1', jobId)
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
    const svc = new DelegateJobService(runner, undefined, undefined, passGates)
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
})
