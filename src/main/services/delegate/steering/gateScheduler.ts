// Batches post-write checks once per checkout during quiet windows so they never hold the model.
// New writes abort and requeue a stale run up to `maxWaitMs` or MAX_INTERRUPTS, after which it
// runs alongside active work. Electron-free; the check runner is injected.

import { existsSync } from 'fs'
import { dirname, join, sep } from 'path'
import type { SteeringGate } from '../../../../shared/delegate/steering'
import type { GateJob } from './attribution'

/**
 * Runs the checks in one checkout and judges each job. Aborting `signal` must
 * stop them. Resolves null when the run was stopped, by us or by anyone else.
 */
export type DelegateGatesFn = (args: {
  dir: string
  projectRoot?: string
  jobs: GateJob[]
  /** Other jobs that wrote here, read once the run is done: a failure can be theirs. */
  others: () => GateJob[]
  signal: AbortSignal
}) => Promise<Map<string, SteeringGate[]> | null>

/** What delegates are doing: writing makes a run stale, reading only competes for the machine. */
export type DelegateActivity = 'write' | 'read' | null

export interface GateSchedulerOptions {
  /** How long delegates stay idle before checks start on their own. */
  quietMs?: number
  /** The longest finished work waits for checks while delegates stay busy. */
  maxWaitMs?: number
  /** Unfinished jobs and what they wrote so far: a run that couldn't wait may catch them midway. */
  inProgress?: () => GateJob[]
  /** A run covering these jobs started, or was stopped and they wait again. */
  onState?: (jobIds: string[], state: 'running' | 'waiting') => void
}

interface PendingGate {
  job: GateJob
  dir: string
  projectRoot?: string
  since: number
  interrupts: number
  settle: (gates: SteeringGate[]) => void
}

interface ActiveGateRun {
  dir: string
  jobs: PendingGate[]
  abort: AbortController
  /** Waited or was interrupted too often: new writes cannot stop it. */
  protected: boolean
}

export const GATE_QUIET_MS = 60_000
export const GATE_MAX_WAIT_MS = 10 * 60_000
const MAX_INTERRUPTS = 2
/** Jobs remembered per checkout for tracing. */
const MAX_WROTE = 50

/** The git checkout holding `path`, which may be a worktree nested in another; else `fallback`. */
export function checkoutOf(path: string, fallback: string): string {
  // Checks owed since the last run of the app can outlive the job's worktree. The checkout around
  // it never had these files, so it must not answer for them.
  if (path.startsWith(fallback + sep) && !existsSync(fallback)) return fallback
  for (let dir = dirname(path); ; dir = dirname(dir)) {
    // `.git` is a folder in a main checkout and a file in a worktree.
    if (existsSync(join(dir, '.git'))) return dir
    if (dir === dirname(dir)) return fallback
  }
}

export class GateScheduler {
  private pending: PendingGate[] = []
  private active: ActiveGateRun | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  /** A caller is waiting for a verdict: don't sit out the quiet period. */
  private urgent = false
  /**
   * Jobs that wrote to each checkout since its checks were last all settled.
   * A failure one of them already answered for is not a later job's fault.
   */
  private readonly wrote = new Map<string, GateJob[]>()
  private readonly quietMs: number
  private readonly maxWaitMs: number

  constructor(
    private readonly run: DelegateGatesFn,
    private readonly activity: () => DelegateActivity,
    private readonly opts: GateSchedulerOptions = {}
  ) {
    this.quietMs = opts.quietMs ?? GATE_QUIET_MS
    this.maxWaitMs = opts.maxWaitMs ?? GATE_MAX_WAIT_MS
  }

  /** Judge what a job wrote. Resolves once a run covering it finishes. */
  async add(job: GateJob, cwd: string, projectRoot?: string): Promise<SteeringGate[]> {
    const verdicts = this.note(job, cwd).map(([dir, part]) => {
      return new Promise<SteeringGate[]>((settle) => {
        this.pending.push({
          job: part,
          dir,
          ...(projectRoot !== undefined && { projectRoot }),
          since: Date.now(),
          interrupts: 0,
          settle
        })
      })
    })
    this.poke()
    return (await Promise.all(verdicts)).flat()
  }

  /**
   * Remember what a job wrote, split by checkout. On its own, for a job that
   * asked for no checks: its failures must not land on another job.
   */
  note(job: GateJob, cwd: string): [dir: string, part: GateJob][] {
    const byDir = new Map<string, GateJob>()
    for (const write of job.writes) {
      const dir = checkoutOf(write.path, cwd)
      const part = byDir.get(dir) ?? { ...job, writes: [] }
      part.writes.push(write)
      byDir.set(dir, part)
    }
    for (const [dir, part] of byDir) {
      this.wrote.set(dir, [...(this.wrote.get(dir) ?? []), part].slice(-MAX_WROTE))
    }
    return [...byDir]
  }

  /** Delegate work started or ended: stop, start or postpone the checks to match. */
  poke(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    const activity = this.activity()
    if (this.active) {
      if (activity === 'write' && !this.active.protected) this.active.abort.abort()
      return
    }
    const next = this.next()
    if (!next) return
    const overdueIn = this.deadline(next) - Date.now()
    if (overdueIn <= 0) return void this.start(next, true)
    if (!activity && this.urgent) return void this.start(next, false)
    this.timer = setTimeout(
      () => {
        // Still idle after the quiet period, or out of patience.
        const overdue = this.deadline(next) <= Date.now()
        if (overdue || !this.activity()) void this.start(next, overdue)
      },
      activity ? overdueIn : Math.min(this.quietMs, overdueIn)
    )
    this.timer.unref?.()
  }

  /** Someone is waiting for a verdict: start as soon as the delegates are idle. */
  expedite(): void {
    if (this.pending.length === 0) return
    this.urgent = true
    this.poke()
  }

  /** When a job's checks go ahead even if delegates are busy. */
  private deadline(p: PendingGate): number {
    return p.interrupts >= MAX_INTERRUPTS ? 0 : p.since + this.maxWaitMs
  }

  private next(): PendingGate | undefined {
    return [...this.pending].sort((a, b) => this.deadline(a) - this.deadline(b))[0]
  }

  private async start(next: PendingGate, isProtected: boolean): Promise<void> {
    const { dir, projectRoot } = next
    const active: ActiveGateRun = {
      dir,
      jobs: this.pending.filter((p) => p.dir === dir),
      abort: new AbortController(),
      protected: isProtected
    }
    this.pending = this.pending.filter((p) => p.dir !== dir)
    this.active = active
    const ids = new Set(active.jobs.map((p) => p.job.jobId))
    this.opts.onState?.([...ids], 'running')
    let gates: Map<string, SteeringGate[]> | null
    try {
      gates = await this.run({
        dir,
        ...(projectRoot !== undefined && { projectRoot }),
        jobs: active.jobs.map((p) => p.job),
        others: () => [
          ...(this.wrote.get(dir) ?? []).filter((j) => !ids.has(j.jobId)),
          ...(this.opts.inProgress?.() ?? [])
        ],
        signal: active.abort.signal
      })
    } catch (err) {
      // surfaced in-band: the caller must see that nothing was checked
      console.warn('[delegate] post-write checks failed to run:', err)
      const summary = `checks could not run: ${err instanceof Error ? err.message : String(err)}`
      const gate: SteeringGate = { name: 'checks', passed: false, unclear: true, summary, dir }
      gates = new Map([...ids].map((id) => [id, [gate]]))
    }
    this.active = null
    if (!gates || active.abort.signal.aborted) {
      for (const p of active.jobs) p.interrupts++
      this.pending.unshift(...active.jobs)
      this.opts.onState?.([...ids], 'waiting')
    } else {
      for (const p of active.jobs) p.settle(gates.get(p.job.jobId) ?? [])
      // A writer still at work may be checked against an earlier run, so it needs the history.
      const settled = !this.pending.some((p) => p.dir === dir) && this.activity() !== 'write'
      if (settled) this.wrote.delete(dir)
    }
    if (this.pending.length === 0) this.urgent = false
    this.poke()
  }
}
