import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DelegateChecks, SteeringGate } from '../../../../shared/delegate/steering'
import {
  DelegateJobService,
  type DelegateJobParams,
  type DelegateRunner,
  type OwedCheck
} from '../DelegateJobService'
import type { DelegateRunResult } from '../runners'
import { checkoutOf, type DelegateGatesFn } from '../steering/gateScheduler'
import { resolveSteering } from '../steering/policy'

// Post-write checks must never hold the model or the caller. They run once per
// checkout when the delegates go idle, give way to new work only so often, and
// their verdict reaches the job, its card and the agent whatever happens to the chat.

const MODEL = 'ollama:qwen4:35b-a3b-q4_K_M'
const QUIET_MS = 1_000
const MAX_WAIT_MS = 20_000
const PASS: SteeringGate = { name: 'test', passed: true, summary: 'passed' }
const FAIL: SteeringGate = { name: 'test', passed: false, summary: '1 new failure from this job' }
const UNCLEAR: SteeringGate = { name: 'test', passed: false, unclear: true, summary: 'not traced' }

const steering = (needs: ['write'] | undefined): ReturnType<typeof resolveSteering> =>
  resolveSteering({
    prompt: 'edit src/a.ts',
    ...(needs && { needs }),
    jobKind: needs ? 'patch' : 'digest',
    model: MODEL,
    allowBash: false
  })
const WRITE_PLAN = steering(['write'])
const READ_PLAN = steering(undefined)

type RunnerOpts = Parameters<DelegateRunner>[0]

interface GateCall {
  args: Parameters<DelegateGatesFn>[0]
  /** Give every job this gate, or each its own. */
  finish: (gate?: SteeringGate | Record<string, SteeringGate>) => Promise<void>
}

const tick = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

let root: string
beforeEach(() => {
  vi.useFakeTimers()
  root = mkdtempSync(join(tmpdir(), 'kleron-gates-'))
  mkdirSync(join(root, '.git'))
  mkdirSync(join(root, 'src'))
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(root, { recursive: true, force: true })
})

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the inferred shape is the rig
function rig() {
  const runs: { opts: RunnerOpts; end: (r: DelegateRunResult) => void }[] = []
  const gateCalls: GateCall[] = []
  const states: [jobId: string, state: DelegateChecks['state']][] = []
  const verdicts: [jobId: string, firstPass: boolean][] = []
  const owed = new Map<string, OwedCheck>()
  const run: DelegateGatesFn = (args) =>
    new Promise((resolve) => {
      gateCalls.push({
        args,
        finish: async (gate = PASS) => {
          const of = (id: string): SteeringGate =>
            'name' in gate ? (gate as SteeringGate) : (gate as Record<string, SteeringGate>)[id]
          resolve(new Map(args.jobs.map((j) => [j.jobId, [of(j.jobId)]])))
          await tick()
        }
      })
      args.signal.addEventListener('abort', () => resolve(null))
    })
  const svc = new DelegateJobService(
    (opts) => new Promise((end) => runs.push({ opts, end })),
    undefined,
    (m) => (m.startsWith('ollama:') ? 'ollama-local' : undefined),
    {
      run,
      onVerdict: (id, { firstPass }) => verdicts.push([id, firstPass]),
      onState: (o, checks) => {
        states.push([o.jobId, checks.state])
        if (checks.gates) owed.delete(o.jobId)
        else owed.set(o.jobId, o)
      },
      quietMs: QUIET_MS,
      maxWaitMs: MAX_WAIT_MS
    }
  )
  const start = (
    conv = 'c1',
    over: Partial<Pick<DelegateJobParams, 'emit' | 'skipChecks' | 'steering' | 'writable'>> = {}
  ): string =>
    svc.start({
      conversationId: conv,
      emit: () => {},
      model: MODEL,
      prompt: 'edit src/a.ts',
      ...(over.writable !== false && { writable: true }),
      steering: over.writable === false ? READ_PLAN : WRITE_PLAN,
      cwd: root,
      projectRoot: root,
      ...over
    } as Parameters<DelegateJobService['start']>[0])
  /** Finish the nth model run, in start order. */
  const model = async (
    n: number,
    files: string[] = ['src/a.ts'],
    over: Partial<DelegateRunResult> = {}
  ): Promise<void> => {
    runs[n].end({
      success: true,
      text: 'done',
      model: MODEL,
      durationMs: 1,
      writtenFiles: files,
      perf: { calls: 2, doneReason: 'stop' },
      ...over
    })
    await tick()
  }
  return { svc, runs, gateCalls, states, verdicts, owed, start, model }
}

const jobsOf = (call: GateCall): string[] => call.args.jobs.map((j) => j.jobId).sort()

describe('when post-write checks run', () => {
  it('returns the result and frees the model as soon as the model is done', async () => {
    const r = rig()
    const a = r.start()
    r.start()
    expect(r.runs).toHaveLength(1)
    await r.model(0)
    const result = await r.svc.await('c1', a)
    expect(result).toMatchObject({ success: true, checksPending: true })
    expect(result?.firstPass).toBeUndefined()
    expect(r.runs).toHaveLength(2)
    expect(r.gateCalls).toHaveLength(0)
  })

  it('checks a whole batch once, after the last job and a quiet period', async () => {
    const r = rig()
    const ids = [r.start(), r.start('c2'), r.start()]
    await r.model(0, ['src/a.ts'])
    await r.model(1, ['src/b.ts'])
    await tick(QUIET_MS * 5)
    expect(r.gateCalls).toHaveLength(0)
    await r.model(2, ['src/a.ts'])
    await tick(QUIET_MS - 1)
    expect(r.gateCalls).toHaveLength(0)
    await tick(1)
    expect(r.gateCalls).toHaveLength(1)
    expect(jobsOf(r.gateCalls[0])).toEqual([...ids].sort())
    await tick(QUIET_MS * 5)
    expect(r.gateCalls).toHaveLength(1)
  })

  it('stops a run when new writing starts and covers its jobs in the next one', async () => {
    const r = rig()
    const a = r.start()
    await r.model(0)
    await tick(QUIET_MS)
    const b = r.start()
    expect(r.gateCalls[0].args.signal.aborted).toBe(true)
    await tick()
    expect(r.svc.status('c1', a)).toMatchObject({ checksPending: true })
    await r.model(1)
    await tick(QUIET_MS)
    expect(r.gateCalls).toHaveLength(2)
    expect(jobsOf(r.gateCalls[1])).toEqual([a, b].sort())
    expect(r.states.filter(([id]) => id === a).map(([, s]) => s)).toEqual([
      'waiting',
      'running',
      'waiting',
      'running'
    ])
  })

  it('stops a run twice at most: the third goes ahead beside the work', async () => {
    const r = rig()
    r.start()
    await r.model(0)
    for (const n of [1, 2]) {
      await tick(QUIET_MS)
      r.start()
      await tick()
      expect(r.gateCalls[n - 1].args.signal.aborted).toBe(true)
      if (n === 1) await r.model(1)
    }
    // Job 3 is still writing, yet the checks are running again.
    expect(r.gateCalls).toHaveLength(3)
    r.start()
    await tick()
    expect(r.gateCalls[2].args.signal.aborted).toBe(false)
  })

  it('does not wait for idle longer than the limit', async () => {
    const r = rig()
    const a = r.start()
    r.start()
    await r.model(0)
    await tick(MAX_WAIT_MS - 1)
    expect(r.gateCalls).toHaveLength(0)
    await tick(1)
    expect(r.gateCalls).toHaveLength(1)
    await r.gateCalls[0].finish()
    expect(r.svc.status('c1', a)).toMatchObject({ firstPass: true })
  })

  it('a read-only job delays a run but does not stop one', async () => {
    const r = rig()
    r.start()
    await r.model(0)
    r.start('c1', { writable: false })
    await tick(QUIET_MS * 3)
    expect(r.gateCalls).toHaveLength(0)
    await r.model(1, [])
    await tick(QUIET_MS)
    r.start('c1', { writable: false })
    expect(r.gateCalls[0].args.signal.aborted).toBe(false)
  })

  it('a host completion does not stop the checks it summarises', async () => {
    const r = rig()
    r.start()
    await r.model(0)
    await tick(QUIET_MS)
    r.svc.start({ conversationId: 'checks', emit: () => {}, model: MODEL, prompt: 'sum' })
    expect(r.gateCalls[0].args.signal.aborted).toBe(false)
  })

  it('forChecks skips the quiet period and returns the verdict', async () => {
    const r = rig()
    const waiting = r.svc.await('c1', r.start(), 60, true)
    await r.model(0)
    expect(r.gateCalls).toHaveLength(1)
    await r.gateCalls[0].finish(FAIL)
    await expect(waiting).resolves.toMatchObject({ success: true, firstPass: false })
  })

  it('forChecks that runs out of time returns the finished result, still pending', async () => {
    const r = rig()
    const a = r.start()
    const waiting = r.svc.await('c1', a, 5, true)
    await r.model(0)
    await tick(5_000)
    await expect(waiting).resolves.toMatchObject({ success: true, checksPending: true })
    expect(r.svc.status('c1', a)).toMatchObject({ read: true })
  })

  it('cancelling the queued job that held checks back lets them run', async () => {
    const r = rig()
    r.start()
    r.svc.cancel('c1', r.start())
    await r.model(0)
    await tick(QUIET_MS)
    expect(r.gateCalls).toHaveLength(1)
  })
})

describe('which jobs are checked', () => {
  it('a failed job that wrote a file is, and is never first-pass', async () => {
    const r = rig()
    const failed = r.start()
    await r.model(0, ['src/a.ts'], { success: false, error: 'boom' })
    await tick(QUIET_MS)
    expect(jobsOf(r.gateCalls[0])).toEqual([failed])
    await r.gateCalls[0].finish(UNCLEAR)
    expect(r.verdicts).toEqual([[failed, false]])
  })

  it("one whose card couldn't be updated is", async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const r = rig()
    const emit: DelegateJobParams['emit'] = ({ type }) => {
      if (type === 'agent:task-done') throw new Error('window is gone')
    }
    const waiting = r.svc.await('c1', r.start('c1', { emit }), 60, true)
    await r.model(0)
    expect(r.gateCalls).toHaveLength(1)
    await r.gateCalls[0].finish()
    await expect(waiting).resolves.toMatchObject({ firstPass: true })
  })

  it('one that wrote nothing is not', async () => {
    const r = rig()
    const a = r.start()
    await r.model(0, [])
    await tick(QUIET_MS * 3)
    expect(r.gateCalls).toHaveLength(0)
    expect((await r.svc.await('c1', a))?.gates?.[0].summary).toMatch(/no files written/)
  })

  it('skipChecks is not, but other jobs are told what it wrote', async () => {
    const r = rig()
    const skipped = r.start('c1', { skipChecks: true })
    const checked = r.start()
    await r.model(0, ['src/a.ts'])
    await r.model(1, ['src/b.ts'])
    await tick(QUIET_MS)
    expect(jobsOf(r.gateCalls[0])).toEqual([checked])
    expect(r.gateCalls[0].args.others().map((j) => j.jobId)).toEqual([skipped])
    const result = await r.svc.await('c1', skipped)
    expect(result?.checksPending).toBeUndefined()
    expect(result?.firstPass).toBeUndefined()
  })

  it('tags each write with the text from before and after, and drops refused calls', async () => {
    const r = rig()
    writeFileSync(join(root, 'src', 'a.ts'), 'old')
    utimesSync(join(root, 'src', 'a.ts'), 5, 5)
    writeFileSync(join(root, 'src', 'b.ts'), 'b')
    r.start()
    const { onStep } = r.runs[0].opts
    const call = (callId: string, path: string, isError: boolean, text?: string): void => {
      onStep?.({
        kind: 'tool-use',
        timestamp: 0,
        toolName: 'edit file',
        toolInput: { path },
        callId
      })
      if (text !== undefined) writeFileSync(join(root, path), text)
      onStep?.({ kind: 'tool-result', timestamp: 0, callId, isError })
    }
    call('1', 'src/a.ts', false, 'mid')
    call('2', 'src/a.ts', true)
    call('3', 'src/a.ts', false, 'new')
    call('4', 'src/b.ts', true)
    call('5', 'src/c.ts', false, 'created')
    // Even with no list from the runner, as with the CLI brands.
    await r.model(0, [], { writtenFiles: undefined })
    await tick(QUIET_MS)
    expect(r.gateCalls[0].args.jobs[0].writes).toEqual([
      { path: join(root, 'src', 'a.ts'), before: 'old', after: 'new', changedAt: 5000 },
      { path: join(root, 'src', 'c.ts'), before: null, after: 'created' }
    ])
  })
})

describe('where a verdict goes', () => {
  it('each job in a batch gets its own', async () => {
    const r = rig()
    const [a, b, c] = [r.start(), r.start(), r.start()]
    for (const n of [0, 1, 2]) await r.model(n)
    await tick(QUIET_MS)
    await r.gateCalls[0].finish({ [a]: PASS, [b]: FAIL, [c]: UNCLEAR })
    expect(r.svc.status('c1', a)).toMatchObject({ firstPass: true, gates: [PASS] })
    expect(r.svc.status('c1', b)).toMatchObject({ firstPass: false, gates: [FAIL] })
    expect(r.svc.status('c1', c)).toMatchObject({ gates: [UNCLEAR] })
    expect(r.svc.status('c1', c)).not.toHaveProperty('firstPass')
    expect(r.verdicts).toEqual([
      [a, true],
      [b, false]
    ])
    expect(r.states.slice(-3)).toEqual([
      [a, 'passed'],
      [b, 'failed'],
      [c, 'unclear']
    ])
  })

  it('is reported to the agent once, unless it already read it', async () => {
    const r = rig()
    const [a, b, c] = [r.start(), r.start(), r.start()]
    for (const n of [0, 1, 2]) await r.model(n)
    expect(r.svc.takeCheckReport('c1')).toBeNull()
    await tick(QUIET_MS)
    await r.gateCalls[0].finish({ [a]: PASS, [b]: FAIL, [c]: FAIL })
    r.svc.status('c1', c)
    const report = r.svc.takeCheckReport('c1')
    expect(report).toContain(`${b} failed: test: 1 new failure from this job`)
    expect(report).toContain(`passed: ${a}`)
    expect(report).not.toContain(c)
    expect(r.svc.takeCheckReport('c1')).toBeNull()
  })

  it('still arrives after the session ended', async () => {
    const r = rig()
    const a = r.start()
    await r.model(0)
    await tick(QUIET_MS)
    r.svc.clearConversation('c1')
    expect(r.gateCalls[0].args.signal.aborted).toBe(false)
    await r.gateCalls[0].finish(FAIL)
    expect(r.verdicts).toEqual([[a, false]])
    expect(r.svc.takeCheckReport('c1')).toContain(a)
  })

  it('covers a job the session end cut off midway', async () => {
    const r = rig()
    const a = r.start()
    r.svc.clearConversation('c1')
    await r.model(0, ['src/a.ts'], { success: false, error: 'Delegate was cancelled.' })
    await tick(QUIET_MS)
    expect(jobsOf(r.gateCalls[0])).toEqual([a])
  })

  it('is still owed after a restart, and then given', async () => {
    const before = rig()
    const a = before.start()
    await before.model(0)
    const saved = JSON.parse(JSON.stringify([...before.owed.values()])) as OwedCheck[]
    expect(saved.map((o) => o.jobId)).toEqual([a])

    const after = rig()
    after.svc.restoreChecks(saved)
    await tick(QUIET_MS)
    expect(after.gateCalls[0].args.jobs[0].writes).toEqual(saved[0].writes)
    await after.gateCalls[0].finish()
    expect(after.verdicts).toEqual([[a, true]])
    expect(after.owed.size).toBe(0)
    expect(after.svc.takeCheckReport('c1')).toContain(`passed: ${a}`)
  })
})

describe('the checkout that is checked', () => {
  let nested: string
  beforeEach(() => {
    nested = join(root, '.claude', 'worktrees', 'w')
    mkdirSync(join(nested, 'src'), { recursive: true })
    writeFileSync(join(nested, '.git'), 'gitdir: elsewhere')
  })

  it('is the nearest one above the file, not the folder the job ran in', () => {
    expect(checkoutOf(join(root, 'src', 'a.ts'), 'x')).toBe(root)
    expect(checkoutOf(join(nested, 'src', 'new', 'a.ts'), 'x')).toBe(nested)
  })

  it('is never the one around a worktree that is gone', () => {
    const worktree = join(root, '.claude', 'worktrees', 'gone')
    expect(checkoutOf(join(worktree, 'src', 'a.ts'), worktree)).toBe(worktree)
  })

  it('runs checkouts one after another and gives the job both verdicts', async () => {
    const r = rig()
    const a = r.start()
    await r.model(0, ['src/a.ts', '.claude/worktrees/w/src/a.ts'])
    await tick(QUIET_MS)
    expect(r.gateCalls.map((c) => c.args.dir)).toEqual([root])
    await r.gateCalls[0].finish()
    await tick(QUIET_MS)
    expect(r.gateCalls.map((c) => c.args.dir)).toEqual([root, nested])
    await r.gateCalls[1].finish(FAIL)
    expect(r.svc.status('c1', a)).toMatchObject({ firstPass: false, gates: [PASS, FAIL] })
  })
})
