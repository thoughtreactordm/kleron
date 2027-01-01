// Live-only, in-memory registry of delegate jobs; nothing is persisted. await is a blocking MCP
// call, since Kleron cannot wake a CLI orchestrator. Concurrency is capped per conversation (FIFO
// queue). Electron-free: the runner is injected. Every terminal job goes to onFinished.

import { createHash, randomBytes } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import { resolve as resolvePath } from 'node:path'
import type { DelegateRouteInfo, RouteDecision } from '../../../shared/delegate/route'
import type { BackgroundTask, StreamEvent, SubagentStep } from '../../../shared/streamEvents'
import type { DelegateRunResult } from './runnerCore'
import type { OllamaRuntimeOverride } from '../../../shared/ollamaRuntime'
import type { DelegateEscalation } from './router/resolveDelegate'
import {
  checksState,
  type DelegateChecks,
  type SteeringGate,
  type ReworkFile,
  type SteeringPlan
} from '../../../shared/delegate/steering'
import { isWriteTool, toolTarget } from '../../../shared/delegate/writtenFiles'
import type { AwakeHolder } from '../../platform/keepAwake'
import {
  fileChangedAt,
  readTag,
  samePath,
  type GateJob,
  type TaggedWrite
} from './steering/attribution'
import type { WrittenFile } from './formatWrites'
import { writtenDiff } from './writtenDiff'
import {
  GateScheduler,
  type DelegateActivity,
  type DelegateGatesFn
} from './steering/gateScheduler'
import { computeFirstPass } from './steering/policy'

/** Emit a synthetic StreamEvent for the job's conversation (agentId/timestamp added by the consumer). */
export type DelegateEmit = (partial: Omit<StreamEvent, 'agentId' | 'timestamp'>) => void

/**
 * Blocking permission gate forwarded from the parent conversation so eligible delegates can invoke
 * companion widget MCP tools under standard approval gates, never silently auto-approved.
 */
export type DelegateDecisionFn = (req: {
  toolName: string
  toolInput: Record<string, unknown>
  message: string
}) => Promise<{ behavior: 'allow' | 'deny'; message?: string }>

/** What the checks said about a write job once they ran. */
export interface DelegateVerdict {
  firstPass: boolean
  checksPassed: boolean
}

/** The runner the service drives; the real one is `runDelegate` in `./index`. */
export type DelegateRunner = (opts: {
  id: string
  /** The job's id, for the runner's diagnostics lines. */
  jobId: string
  /** Parent conversation id for approval-gated companion MCP calls. */
  conversationId?: string
  /** Parent conversation approval gate for companion widget MCP tools. */
  requestDecision?: DelegateDecisionFn
  prompt: string
  files?: string[]
  wikiDocs?: string[]
  timeoutSeconds?: number
  cwd?: string
  /** PM root for wiki reads and the route log; unset → the open project. */
  projectRoot?: string
  signal?: AbortSignal
  onStep?: (step: SubagentStep) => void
  /** A plain completion with no tools (`RunDelegateOptions.toolless`). */
  toolless?: boolean
  /** File writes granted (`needs: ['write']`). Off → the delegate is read-only. */
  writable?: boolean
  /** Force shell/bash tools off even when `agents.delegator.allowBash` is enabled (e.g. widget delegates). */
  disallowBash?: boolean
  /** Task class hint, used to pick the delegate's reasoning effort. */
  taskClass?: string
  /** Per-job Ollama runtime (`kleron_delegate`'s `runtime`), already normalized. */
  runtime?: OllamaRuntimeOverride
  /** Steering runtime defaults (from the job's plan); applied below the model profile. */
  steeringRuntime?: OllamaRuntimeOverride
  /** Steering clauses for the system prompt (from the job's steering plan). */
  steeringClauses?: readonly string[]
  /** Test-authoring micro-spec id (from the job's steering plan), when set. */
  microSpec?: string
  /** Files the error output names (from the job's steering plan), when set. */
  reworkFiles?: readonly ReworkFile[]
}) => Promise<DelegateRunResult>

export type DelegateJobStatus = 'queued' | 'running' | 'done' | 'failed'

export interface DelegateJobParams {
  conversationId: string
  /** Emits the job's task-* lifecycle events; captured for the async terminal event. */
  emit: DelegateEmit
  /** Parent conversation approval gate for companion widget MCP tools. */
  requestDecision?: DelegateDecisionFn
  /** Resolved brand-qualified delegate id (e.g. `ollama:qwen3:8b`). */
  model: string
  prompt: string
  files?: string[]
  wikiDocs?: string[]
  timeoutSeconds?: number
  cwd?: string
  /** PM root for wiki reads and the route log; unset → the open project. */
  projectRoot?: string
  /** Set when the router picked `model`; absent for explicit/default ids. */
  route?: RouteDecision
  /** Where a failed routed run goes next. Absent → no escalation. */
  escalation?: DelegateEscalation
  /** How `model` was chosen; absent → explicit. */
  source?: 'explicit' | 'default' | 'router'
  /** A plain completion with no tools (`RunDelegateOptions.toolless`). */
  toolless?: boolean
  /** File writes granted (`needs: ['write']`). Off → the delegate is read-only. */
  writable?: boolean
  /** Force shell/bash tools off even when `agents.delegator.allowBash` is enabled (e.g. widget delegates). */
  disallowBash?: boolean
  /** Task class hint for reasoning effort selection. */
  taskClass?: string
  /** Per-job Ollama runtime (`kleron_delegate`'s `runtime`), already normalized. */
  runtime?: OllamaRuntimeOverride
  /** Ollama defaults for a job with no steering plan; applied below the model profile. */
  steeringRuntime?: OllamaRuntimeOverride
  /** The `kleron_delegate` arguments without the prompt, saved with the job so it can run again. */
  call?: Record<string, unknown>
  /**
   * The steering plan this job runs under (tool surface + runtime defaults +
   * clauses + warnings). Rides the route-log record via `params`.
   */
  steering?: SteeringPlan
  /** The caller runs its own checks: skip the post-write ones, and give no first-pass verdict. */
  skipChecks?: boolean
}

/** One runner call: the first attempt, then any escalation. */
export interface DelegateJobRun {
  /** Brand-qualified id that ran. */
  model: string
  result: DelegateRunResult
}

/** A job at its terminal state, as handed to `onFinished`. */
export interface DelegateJobRecord {
  jobId: string
  conversationId: string
  promptHead: string
  finishedAt: number
  params: DelegateJobParams
  /** Final model (the escalation's, when one ran). */
  model: string
  /** Routed jobs only; `tier` is the final run's. */
  route?: DelegateRouteInfo
  /** Empty when the job was cancelled before it started. */
  runs: DelegateJobRun[]
  result: DelegateRunResult
  cancelled: boolean
  /** Post-write gates known at settle time; later runs report to `onVerdict`. */
  gates?: SteeringGate[]
  /** First-pass verdict for steered jobs; absent on unsteered jobs. */
  firstPass?: boolean
}

export type DelegateJobFinished = (record: DelegateJobRecord) => void

/** A finished job whose checks haven't reported. Plain data, so it can outlive the app. */
export interface OwedCheck extends GateJob {
  conversationId: string
  label: string
  status: 'done' | 'failed'
  finishedAt: number
  cwd: string
  projectRoot?: string
  /** What `computeFirstPass` needs beside the gates. */
  doneReason?: string
  calls: number
}

/** Formats what a job wrote before anyone reads it, injected as the checks are. */
export interface DelegateFormatOptions {
  /** The formatted text, or undefined when the file must stay as it is. */
  format(file: WrittenFile): Promise<string | undefined>
  /** Whether a file's text from before the job held changes that weren't committed. */
  hasUncommittedChanges(path: string, text: string): Promise<boolean>
}

/** The post-write checks, injected so the service stays electron-free. */
export interface DelegateCheckOptions {
  run: DelegateGatesFn
  /** Why a job's writes can't be checked at all, or null when they can. */
  unavailable?: (params: DelegateJobParams) => string | null
  /** The verdict of a finished job. Not called when the checks couldn't tell. */
  onVerdict?: (jobId: string, verdict: DelegateVerdict) => void
  /** Every change in where a job's checks stand. A verdict ends them. */
  onState?: (owed: OwedCheck, checks: DelegateChecks) => void
  quietMs?: number
  maxWaitMs?: number
}

interface JobWrite {
  before: string | null
  changedAt?: number
  /** The job's first write to the file, while it is under way. */
  callId?: string
  /** The latest write to it, and the text that write left. Unset when it wasn't seen. */
  lastCallId?: string
  after?: string | null
}

interface DelegateJob {
  jobId: string
  /** Start order within this process; lower is older. */
  seq: number
  conversationId: string
  emit: DelegateEmit
  model: string
  promptHead: string
  status: DelegateJobStatus
  /** The queue place the chat was last told. Unset until its first event as a queued job. */
  announcedPlace?: string
  startedAt: number
  finishedAt?: number
  result?: DelegateRunResult
  /** Resolves when the job reaches a terminal state; backs `await`. */
  completion: Promise<DelegateRunResult>
  settle: (result: DelegateRunResult) => void
  /** Resolves when post-write checks reported; set while they are owed. */
  checked?: Promise<void>
  /** Files its tools wrote, by path, with the text from before its first write. */
  writes: Map<string, JobWrite>
  controller: AbortController
  /** Runner inputs, retained so a queued job can start when a slot frees. */
  params: DelegateJobParams
  /** Routed jobs only; `model`/`tier` track the run in flight. */
  route?: DelegateRouteInfo
  runs: DelegateJobRun[]
  /** Set when the job is cancelled; shown as its error. */
  cancelledWhy?: string
  /** How far it was when it was cancelled. */
  cancelledWhile?: 'queued' | 'running'
  /** Set once the result reached whoever asked for it; higher is more recent. */
  readSeq?: number
  /** The result's text was dropped to save memory. Its outcome and files are still here. */
  dropped?: boolean
}

/** A non-blocking snapshot of a job (no internals / emit closure). */
export interface DelegateJobSnapshot {
  jobId: string
  model: string
  status: DelegateJobStatus
  promptHead: string
  startedAt: number
  finishedAt?: number
  durationMs?: number
  success?: boolean
  error?: string
  checksPending?: true
  firstPass?: boolean
  /** One job by id only: the list stays small. */
  gates?: SteeringGate[]
  /** Finished jobs only: whether the result was collected. */
  read?: boolean
  writtenFiles?: string[]
}

/** What `cancelAll` did: jobs it cancelled, and jobs that had already finished. */
export interface DelegateCancelOutcome {
  cancelled: string[]
  alreadyFinished: string[]
}

/**
 * What `await` returns when its own timeout ends before the job does. The job
 * goes on. `success: false` keeps a caller that treats this as a result failing
 * closed; a caller that can wait again checks `isAwaitTimeout` first.
 */
export interface DelegateAwaitTimeout extends DelegateRunResult {
  stillRunning: true
  status: 'queued' | 'running'
}

export function isAwaitTimeout(result: DelegateRunResult): result is DelegateAwaitTimeout {
  return (result as Partial<DelegateAwaitTimeout>).stillRunning === true
}

const CONCURRENCY_PER_CONVERSATION = 4
const READ_RESULTS_KEPT = 20
const UNREAD_RESULTS_KEPT = 200
/** Characters of unread result text kept per conversation. */
const UNREAD_TEXT_KEPT = 5_000_000
/** Unread jobs remembered per conversation, with or without their text. */
const UNREAD_JOBS_KEPT = 1000
const DEFAULT_JOB_TIMEOUT_MS = 120_000
/** Files remembered as holding only committed and delegated text. */
const DELEGATED_FILES_KEPT = 1000
/** Formatting past this is given up, so a hanging Prettier can't hold the result back for long. */
const FORMAT_BUDGET_MS = 30_000
/** Unread check verdicts kept per conversation. */
const REPORTS_PER_CONVERSATION = 20

const hashOf = (text: string): string => createHash('sha1').update(text).digest('hex')

function promptHead(prompt: string): string {
  const oneLine = prompt.replace(/\s+/g, ' ').trim()
  return oneLine.length > 80 ? oneLine.slice(0, 80) + '…' : oneLine
}

/** A finished job's card shows its answer, or why there is none. */
function cardResult(result: DelegateRunResult): string {
  return result.success ? result.text : (result.error ?? result.text)
}

export class DelegateJobService {
  private jobs = new Map<string, DelegateJob>()
  /** FIFO queue of jobIds waiting for a concurrency slot, per conversation. */
  private queues = new Map<string, string[]>()
  private running = new Map<string, number>()
  private seq = 0
  private reads = 0
  /** Counts each chat's session starts and ends: a wait that outlives its session was read by nobody. */
  private sessions = new Map<string, number>()
  /** Chats whose new session has not heard about earlier jobs yet, with the last job before it. */
  private earlier = new Map<string, number>()
  /** Per conversation, the job ids whose one rework is spent. Outlives the trim of finished jobs. */
  private reworkSpent = new Map<string, Set<string>>()
  /**
   * Marks this process's ids (`dlg-<boot>-<n>`). `seq` restarts at 1 with the
   * app, and the chat stores each job's card by conversation and job id, so a
   * bare counter would hand a new job the stored result of an older one.
   */
  private readonly boot = randomBytes(4).readUInt32BE(0).toString(36).padStart(4, '0').slice(-4)

  /** jobId of each running job that holds an exclusive resource, and the resource's key. */
  private heldKeys = new Map<string, string>()

  /** Keep-awake releases by jobId, held from start (queued or running) until the job settles. */
  private awakeHolds = new Map<string, () => void>()

  private releaseAwake(jobId: string): void {
    const release = this.awakeHolds.get(jobId)
    if (!release) return
    this.awakeHolds.delete(jobId)
    release()
  }

  /**
   * `exclusiveKey` names a resource only one job may use at a time, or returns
   * undefined for a job that shares nothing. A local Ollama server is one: it
   * serves a single slot, and overlapping jobs evict each other's prompt cache.
   */
  constructor(
    private readonly runner: DelegateRunner,
    private readonly onFinished?: DelegateJobFinished,
    private readonly exclusiveKey?: (model: string) => string | undefined,
    private readonly checks?: DelegateCheckOptions,
    private readonly awake?: AwakeHolder,
    private readonly formatter?: DelegateFormatOptions
  ) {
    if (!checks) return
    this.gates = new GateScheduler(checks.run, () => this.activity(), {
      ...(checks.quietMs !== undefined && { quietMs: checks.quietMs }),
      ...(checks.maxWaitMs !== undefined && { maxWaitMs: checks.maxWaitMs }),
      inProgress: () => this.inProgress(),
      onState: (jobIds, state) => {
        for (const id of jobIds) {
          const owed = this.owed.get(id)
          if (owed) this.checksChanged(owed, { state })
        }
      }
    })
  }

  private readonly gates?: GateScheduler
  /** Hashes of files as a job left them, where nothing in them was the user's uncommitted work. */
  private readonly delegated = new Map<string, string>()
  /** Finished jobs whose checks haven't reported, whether or not their chat is still open. */
  private readonly owed = new Map<string, OwedCheck>()
  /** Verdicts the conversation's agent hasn't been told, by job. */
  private readonly reports = new Map<string, Map<string, SteeringGate[]>>()

  /**
   * What the steered jobs are doing: a writer makes a check run stale, a job on
   * the local model is slowed by one. Host completions are not steered, so a
   * check's own failure summary never stops the run it belongs to.
   */
  private activity(): DelegateActivity {
    let reading = false
    for (const job of this.jobs.values()) {
      if (job.result || !job.params.steering) continue
      if (job.params.writable) return 'write'
      reading ||= this.exclusiveKey?.(job.model) !== undefined
    }
    return reading ? 'read' : null
  }

  private inProgress(): GateJob[] {
    return [...this.jobs.values()]
      .filter((j) => !j.result && j.writes.size > 0)
      .map((j) => ({ jobId: j.jobId, startedAt: j.startedAt, writes: this.tagged(j) }))
  }

  /**
   * Register a job and either run it now (a slot is free) or queue it FIFO.
   * Returns the jobId immediately — the caller awaits separately.
   */
  start(params: DelegateJobParams): string {
    const seq = ++this.seq
    const jobId = `dlg-${this.boot}-${seq}`
    let settle!: (result: DelegateRunResult) => void
    const completion = new Promise<DelegateRunResult>((resolve) => {
      settle = resolve
    })
    const job: DelegateJob = {
      jobId,
      seq,
      conversationId: params.conversationId,
      emit: params.emit,
      model: params.model,
      promptHead: promptHead(params.prompt),
      status: 'queued',
      startedAt: Date.now(),
      completion,
      settle,
      controller: new AbortController(),
      params,
      runs: [],
      writes: new Map(),
      ...(params.route && {
        route: {
          tier: params.route.tier,
          model: params.model,
          source: params.route.source,
          ...(params.route.profile && {
            confidence: params.route.profile.confidence,
            profile: params.route.profile
          }),
          reasons: params.route.reasons,
          ...(params.route.decision && { transport: params.route.decision.transport }),
          hops: []
        }
      })
    }
    this.jobs.set(jobId, job)
    const reworkOf = params.call?.['reworkOf']
    if (typeof reworkOf === 'string') {
      this.spendRework(params.conversationId, reworkOf, jobId)
    }
    if (params.steering?.jobKind === 'rework') this.spendRework(params.conversationId, jobId)
    if (this.awake) this.awakeHolds.set(jobId, this.awake.hold(`delegate ${jobId}`))
    this.pump(params.conversationId, jobId)
    this.gates?.poke()
    this.announceQueue(params.conversationId)
    return jobId
  }

  /** Tell the chat each waiting job's place, when it has none yet or it changed. */
  private announceQueue(conversationId: string): void {
    const queue = this.queues.get(conversationId) ?? []
    const runningSiblings = this.runningCount(conversationId)
    for (const [index, jobId] of queue.entries()) {
      const job = this.jobs.get(jobId)
      const place = `${index + 1}/${runningSiblings}`
      if (!job || job.announcedPlace === place) continue
      const type = job.announcedPlace ? 'agent:task-updated' : 'agent:task-started'
      job.announcedPlace = place
      job.emit({
        type,
        message: `Delegate: ${job.promptHead}`,
        backgroundTask: {
          ...this.task(job),
          status: 'queued',
          queuePosition: index + 1,
          runningSiblings,
          subagent: {
            source: 'kleron-delegate',
            prompt: job.params.prompt,
            model: job.model,
            call: job.params.call
          }
        }
      })
    }
  }

  /**
   * Waits for the job (and post-write checks when `forChecks` is set) until `timeoutSeconds`.
   * An await timeout returns `DelegateAwaitTimeout` without cancelling the job, so a later
   * await still sees it; if checks miss the deadline, the result keeps `checksPending`. Null for a
   * job this conversation doesn't know.
   */
  async await(
    conversationId: string,
    jobId: string,
    timeoutSeconds?: number,
    forChecks = false
  ): Promise<DelegateRunResult | null> {
    const job = this.jobs.get(jobId)
    if (!job || job.conversationId !== conversationId) return null
    if (job.result && !(forChecks && job.checked))
      return this.markRead(job, this.read(job, job.result))

    const session = this.sessions.get(conversationId)
    const timeoutMs =
      typeof timeoutSeconds === 'number' && timeoutSeconds > 0
        ? timeoutSeconds * 1000
        : DEFAULT_JOB_TIMEOUT_MS
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<DelegateRunResult>((resolve) => {
      timer = setTimeout(() => {
        if (job.result) return resolve(this.read(job, job.result))
        const status = job.status === 'queued' ? 'queued' : 'running'
        const seconds = Math.round(timeoutMs / 1000)
        const waiting: DelegateAwaitTimeout = {
          success: false,
          text: '',
          model: job.model,
          durationMs: Date.now() - job.startedAt,
          stillRunning: true,
          status,
          error:
            `Still ${status} after waiting ${seconds}s: the wait ended, the job did not. ` +
            'Await it again.'
        }
        resolve(waiting)
      }, timeoutMs)
      timer.unref?.()
    })
    try {
      const done = await Promise.race([job.completion, timeout])
      const listening = this.sessions.get(conversationId) === session
      const deliver = (r: DelegateRunResult): DelegateRunResult =>
        listening && !isAwaitTimeout(r) ? this.markRead(job, this.read(job, r)) : r
      if (!forChecks || !job.checked) return deliver(job.result ?? done)
      this.gates?.expedite()
      const checked = await Promise.race([job.checked.then(() => job.result ?? done), timeout])
      return deliver(checked)
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  private markRead(job: DelegateJob, result: DelegateRunResult): DelegateRunResult {
    job.readSeq = ++this.reads
    this.trimFinished(job.conversationId)
    return result
  }

  /** The chat has a new agent session, which has not heard about the jobs before it. */
  sessionStarted(conversationId: string): void {
    this.sessionEnded(conversationId)
    this.announceJobs(conversationId)
  }

  /** The agent's next Kleron reply says which jobs the chat has: it did not start all of them. */
  announceJobs(conversationId: string): void {
    this.earlier.set(conversationId, this.seq)
  }

  /** The chat's agent session is gone. Its jobs go on; an open wait no longer counts as read. */
  sessionEnded(conversationId: string): void {
    this.sessions.set(conversationId, (this.sessions.get(conversationId) ?? 0) + 1)
  }

  /** Whether this job was itself a rework, or already had one. */
  reworkBudgetSpent(conversationId: string, jobId: string): boolean {
    return this.reworkSpent.get(conversationId)?.has(jobId) === true
  }

  private spendRework(conversationId: string, ...jobIds: string[]): void {
    const spent = this.reworkSpent.get(conversationId) ?? new Set<string>()
    for (const jobId of jobIds) spent.add(jobId)
    this.reworkSpent.set(conversationId, spent)
  }

  /**
   * The jobs from before this session, once per session. Empty when each of
   * them is finished and read.
   */
  takeEarlierJobs(conversationId: string): DelegateJobSnapshot[] {
    const last = this.earlier.get(conversationId)
    if (last === undefined) return []
    this.earlier.delete(conversationId)
    const jobs = Array.from(this.jobs.values()).filter(
      (j) => j.conversationId === conversationId && j.seq <= last
    )
    return jobs.some((j) => !j.readSeq) ? jobs.map((j) => this.snapshot(j)) : []
  }

  /** Non-blocking snapshot: one job (by id) or all jobs for the conversation. */
  status(
    conversationId: string,
    jobId?: string
  ): DelegateJobSnapshot | DelegateJobSnapshot[] | null {
    if (jobId) {
      const job = this.jobs.get(jobId)
      if (!job || job.conversationId !== conversationId) return null
      if (job.result) this.read(job, job.result)
      return { ...this.snapshot(job), ...(job.result?.gates && { gates: job.result.gates }) }
    }
    return Array.from(this.jobs.values())
      .filter((j) => j.conversationId === conversationId)
      .map((j) => this.snapshot(j))
  }

  /** Every job of the chat that is still known here, as its card shows it. */
  tasks(conversationId: string): BackgroundTask[] {
    const queue = this.queues.get(conversationId) ?? []
    return Array.from(this.jobs.values())
      .filter((job) => job.conversationId === conversationId)
      .map((job) => ({
        ...this.task(job),
        status: job.status,
        ...(job.status === 'queued' && {
          queuePosition: queue.indexOf(job.jobId) + 1,
          runningSiblings: this.runningCount(conversationId)
        }),
        ...(job.finishedAt && { finishedAt: job.finishedAt }),
        ...(job.status === 'failed' && job.cancelledWhile && { cancelled: job.cancelledWhile }),
        subagent: {
          source: 'kleron-delegate' as const,
          model: job.model,
          // Finished jobs drop their prompt; the saved card still has it.
          ...(job.params.prompt && { prompt: job.params.prompt }),
          ...(job.result && { result: cardResult(job.result) })
        }
      }))
  }

  /** Brand-qualified models of every queued or running job, across conversations. */
  activeModels(): string[] {
    return Array.from(this.jobs.values())
      .filter((j) => j.status === 'queued' || j.status === 'running')
      .map((j) => j.model)
  }

  /**
   * Aborts one job. A queued job settles at once as cancelled; a running one aborts its runner
   * signal and settles when the runner returns. Finished jobs are a no-op. Returns false for a job
   * unknown to this conversation.
   */
  cancel(conversationId: string, jobId: string, why?: string): boolean {
    const known = this.cancelJob(conversationId, jobId, why)
    this.announceQueue(conversationId)
    return known
  }

  private cancelJob(
    conversationId: string,
    jobId: string,
    why = 'Delegate was cancelled.'
  ): boolean {
    const job = this.jobs.get(jobId)
    if (!job || job.conversationId !== conversationId) return false
    if (job.result) return true

    const queue = this.queues.get(conversationId)
    if (queue) {
      const idx = queue.indexOf(jobId)
      if (idx >= 0) queue.splice(idx, 1)
    }

    job.cancelledWhy ??= why
    job.cancelledWhile ??= job.status === 'queued' ? 'queued' : 'running'
    job.controller.abort()

    if (job.status === 'queued') {
      const result: DelegateRunResult = {
        success: false,
        text: '',
        model: job.model,
        durationMs: 0,
        error: job.cancelledWhy
      }
      job.status = 'failed'
      job.finishedAt = Date.now()
      job.result = result
      job.settle(result)
      this.releaseAwake(jobId)
      this.finished(job)
      this.gates?.poke()
      // A queued job never sent `agent:task-started`, so the chat has no task
      // for its card. This one event carries the whole card: what was asked,
      // of which model, and that it was cancelled.
      job.emit({
        type: 'agent:task-done',
        message: `Delegate: ${job.promptHead}`,
        backgroundTask: {
          ...this.task(job),
          finishedAt: job.finishedAt,
          status: 'failed',
          cancelled: 'queued',
          subagent: {
            source: 'kleron-delegate',
            prompt: job.params.prompt,
            model: job.model,
            result: result.error
          }
        }
      })
    }
    return true
  }

  /**
   * Cancels a conversation's unfinished jobs. Unlike clearConversation, jobs stay registered so an
   * await still returns the cancelled result. Queued jobs leave the queue synchronously, so none
   * starts when a slot frees. scope 'queued' lets running jobs finish.
   */
  cancelAll(
    conversationId: string,
    scope: 'all' | 'queued' = 'all',
    why?: string
  ): DelegateCancelOutcome {
    const outcome: DelegateCancelOutcome = { cancelled: [], alreadyFinished: [] }
    for (const job of Array.from(this.jobs.values())) {
      if (job.conversationId !== conversationId) continue
      if (job.result) {
        outcome.alreadyFinished.push(job.jobId)
      } else if (scope === 'all' || job.status === 'queued') {
        this.cancelJob(conversationId, job.jobId, why)
        outcome.cancelled.push(job.jobId)
      }
    }
    this.announceQueue(conversationId)
    return outcome
  }

  /**
   * Drop a conversation's jobs (session end) — aborts anything in flight. What
   * they wrote stays on disk, so checks still owed run and report all the same.
   */
  clearConversation(conversationId: string): void {
    // Cancel first, so open waits settle and the cards stop saying "Queued".
    this.cancelAll(conversationId)
    for (const [jobId, job] of this.jobs) {
      if (job.conversationId === conversationId) {
        this.releaseAwake(jobId)
        this.jobs.delete(jobId)
      }
    }
    this.queues.delete(conversationId)
    this.running.delete(conversationId)
    this.earlier.delete(conversationId)
    this.reworkSpent.delete(conversationId)
    this.gates?.poke()
  }

  private snapshot(job: DelegateJob): DelegateJobSnapshot {
    return {
      jobId: job.jobId,
      model: job.model,
      status: job.status,
      promptHead: job.promptHead,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      durationMs: job.result?.durationMs,
      success: job.result?.success,
      error: job.result?.error,
      ...(job.result && { read: job.readSeq !== undefined }),
      ...(job.result?.writtenFiles?.length && { writtenFiles: job.result.writtenFiles }),
      ...(job.result?.checksPending && { checksPending: true as const }),
      ...(job.result?.firstPass !== undefined && { firstPass: job.result.firstPass }),
      ...(job.result?.perf && { perf: job.result.perf })
    }
  }

  /** Start `jobId` if a slot is free, else queue it; then drain what fits. */
  private pump(conversationId: string, jobId?: string): void {
    if (jobId) this.enqueue(conversationId, jobId)
    const queue = this.queues.get(conversationId)
    if (!queue) return
    for (let i = 0; i < queue.length;) {
      if (this.runningCount(conversationId) >= CONCURRENCY_PER_CONVERSATION) return
      const job = this.jobs.get(queue[i])
      const key = job && this.exclusiveKey?.(job.model)
      // Its resource is busy: it keeps its place, and jobs behind it that need
      // nothing exclusive may start.
      if (key && this.keyBusy(key)) {
        i++
        continue
      }
      queue.splice(i, 1)
      if (!job) continue
      if (key) this.heldKeys.set(job.jobId, key)
      void this.run(job)
    }
  }

  private keyBusy(key: string): boolean {
    for (const held of this.heldKeys.values()) if (held === key) return true
    return false
  }

  /**
   * Free the resource `job` held and start whatever was waiting for it, oldest
   * job first across conversations.
   */
  private releaseKey(job: DelegateJob): void {
    if (!this.heldKeys.delete(job.jobId)) return
    const seqOf = (id: string): number => this.jobs.get(id)?.seq ?? 0
    const waiting = [...this.queues.entries()]
      .filter(([, queue]) => queue.length > 0)
      .sort(([, a], [, b]) => seqOf(a[0]) - seqOf(b[0]))
    for (const [conversationId] of waiting) {
      this.pump(conversationId)
      this.announceQueue(conversationId)
    }
  }

  private enqueue(conversationId: string, jobId: string): void {
    const queue = this.queues.get(conversationId) ?? []
    queue.push(jobId)
    this.queues.set(conversationId, queue)
  }

  private runningCount(conversationId: string): number {
    return this.running.get(conversationId) ?? 0
  }

  /** The fields every task-* event for this job repeats. */
  private task(
    job: DelegateJob
  ): Pick<BackgroundTask, 'id' | 'taskType' | 'label' | 'startedAt' | 'route' | 'cwd'> {
    return {
      id: job.jobId,
      taskType: 'delegate',
      label: `Delegate (${job.model}): ${job.promptHead}`,
      startedAt: job.startedAt,
      ...(job.params.cwd && { cwd: job.params.cwd }),
      // Copied: the emit consumer may hold the object while later hops mutate ours.
      ...(job.route && { route: { ...job.route, hops: [...job.route.hops] } })
    }
  }

  private async runOnce(job: DelegateJob): Promise<DelegateRunResult> {
    const model = job.model
    const result = await this.callRunner(job)
    job.runs.push({ model, result })
    for (const file of result.writtenFiles ?? []) {
      const path = this.resolveWrite(job, file)
      // Reported but never seen as a tool call: with no earlier text, its
      // current one stands in, so no single line gets pinned on this job.
      if (!job.writes.has(path)) job.writes.set(path, { before: readTag(path) })
    }
    return result
  }

  private resolveWrite(job: DelegateJob, file: string): string {
    return resolvePath(job.params.cwd ?? '', file)
  }

  /** Note each file a tool call writes, with its text from before the job's first write to it. */
  private tagWrite(job: DelegateJob, step: SubagentStep): void {
    if (!job.params.writable) return
    if (step.kind === 'tool-use') {
      const target = isWriteTool(step.toolName) && toolTarget(step.toolInput)
      if (!target) return
      const path = this.resolveWrite(job, target)
      const earlier = job.writes.get(path)
      if (earlier) {
        earlier.lastCallId = step.callId
      } else {
        const changedAt = fileChangedAt(path)
        job.writes.set(path, {
          before: readTag(path),
          ...(changedAt !== undefined && { changedAt }),
          ...(step.callId && { callId: step.callId, lastCallId: step.callId })
        })
      }
    } else if (step.kind === 'tool-result' && step.callId) {
      for (const [path, write] of job.writes) {
        if (write.lastCallId === step.callId && !step.isError) write.after = readTag(path)
        if (write.callId !== step.callId) continue
        // A refused or failed call changed nothing; a later one is tagged afresh.
        if (step.isError) job.writes.delete(path)
        else delete write.callId
      }
    }
  }

  /** The job's writes as they are on disk now. */
  private tagged(job: DelegateJob): TaggedWrite[] {
    return [...job.writes].map(([path, { before, changedAt }]) => ({
      path,
      before,
      after: readTag(path),
      ...(changedAt !== undefined && { changedAt })
    }))
  }

  /**
   * Format the files the job wrote. A file is left alone when anyone else may have text in it: it
   * held uncommitted changes before the job, it changed since the job's last write, or another job
   * is still writing it.
   */
  private async formatWrites(job: DelegateJob): Promise<void> {
    const { formatter } = this
    if (!formatter) return
    const giveUpAt = Date.now() + FORMAT_BUDGET_MS
    for (const [path, write] of job.writes) {
      const { before, after, changedAt } = write
      // A file that was there but too large to tag also has no `before`.
      if (typeof after !== 'string' || (before === null && changedAt !== undefined)) continue
      const untouched = (): boolean => readTag(path) === after && !this.writtenByOther(job, path)
      const known = before !== null && this.delegated.get(path) === hashOf(before)
      if (!untouched()) continue
      if (!known && before !== null && (await formatter.hasUncommittedChanges(path, before))) {
        continue
      }
      const late = Date.now() > giveUpAt
      const formatted = late ? undefined : await formatter.format({ path, before, after })
      if (job.controller.signal.aborted) return
      if (!untouched()) continue
      if (formatted !== undefined && formatted !== after) writeFileSync(path, formatted)
      this.delegated.delete(path)
      this.delegated.set(path, hashOf(formatted ?? after))
      if (this.delegated.size > DELEGATED_FILES_KEPT) {
        this.delegated.delete([...this.delegated.keys()][0])
      }
    }
  }

  private writtenByOther(job: DelegateJob, path: string): boolean {
    return [...this.jobs.values()].some(
      (other) =>
        other !== job && !other.result && [...other.writes.keys()].some((p) => samePath(p, path))
    )
  }

  private async callRunner(job: DelegateJob): Promise<DelegateRunResult> {
    const startedAt = Date.now()
    try {
      // It can wait in the queue long after its chat moved on. Never run it somewhere else.
      if (job.announcedPlace && job.params.cwd && !existsSync(job.params.cwd)) {
        throw new Error(`The folder this job was started in no longer exists: ${job.params.cwd}`)
      }
      const steeringRuntime = job.params.steering?.runtime ?? job.params.steeringRuntime
      const result = await this.runner({
        id: job.model,
        jobId: job.jobId,
        conversationId: job.conversationId,
        ...(job.params.requestDecision && { requestDecision: job.params.requestDecision }),
        prompt: job.params.prompt,
        files: job.params.files,
        wikiDocs: job.params.wikiDocs,
        timeoutSeconds: job.params.timeoutSeconds,
        cwd: job.params.cwd,
        projectRoot: job.params.projectRoot,
        ...(job.params.toolless && { toolless: true }),
        ...(job.params.writable && { writable: true }),
        ...(job.params.disallowBash && { disallowBash: true }),
        ...(job.params.taskClass && { taskClass: job.params.taskClass }),
        ...(job.params.runtime && { runtime: job.params.runtime }),
        ...(steeringRuntime && { steeringRuntime }),
        ...(job.params.steering?.clauses.length && {
          steeringClauses: job.params.steering.clauses
        }),
        ...(job.params.steering?.microSpec && { microSpec: job.params.steering.microSpec }),
        ...(job.params.steering?.reworkFiles && { reworkFiles: job.params.steering.reworkFiles }),
        signal: job.controller.signal,
        // Rides the shared `agent:task-updated` + `subagentStep` rail; `subagent` is omitted
        // because the prompt already shipped on `agent:task-started` and the renderer merges by id.
        onStep: (step) => {
          this.tagWrite(job, step)
          job.emit({
            type: 'agent:task-updated',
            message: `Delegate: ${job.promptHead}`,
            backgroundTask: { ...this.task(job), status: 'running' },
            subagentStep: step
          })
        }
      })
      // Echo the runtime that applied: the runner's resolved values when it reports them, else the
      // caller's override on an Ollama hop, else nothing.
      const { runtime: resolved, ...rest } = result
      const caller = job.model.startsWith('ollama:') ? job.params.runtime : undefined
      const runtime = [resolved, caller].find((r) => r && Object.keys(r).length > 0)
      return { ...rest, ...(runtime && { runtime }) }
    } catch (err) {
      // surfaced: becomes the failed run result's error
      return {
        success: false,
        text: '',
        model: job.model,
        durationMs: Date.now() - startedAt,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  }

  /** Record the run that just finished as a hop (routed jobs only). */
  private recordHop(job: DelegateJob, result: DelegateRunResult): void {
    job.route?.hops.push({
      model: job.route.model,
      tier: job.route.tier,
      ...(!result.success && { error: result.error ?? 'failed' })
    })
  }

  /** Run a job to its end. Whatever happens, the exclusive resource it held is freed. */
  private async run(job: DelegateJob): Promise<void> {
    try {
      await this.runJob(job)
    } catch (err) {
      // The runner never throws; this is an emit or a hook failing around it.
      console.warn(`[delegate] ${job.jobId} failed outside its runner:`, err)
      if (!job.result) {
        const result: DelegateRunResult = {
          success: false,
          text: '',
          model: job.model,
          durationMs: Date.now() - job.startedAt,
          error: `Delegate job failed: ${err instanceof Error ? err.message : String(err)}`
        }
        job.status = 'failed'
        job.finishedAt = Date.now()
        job.result = result
        job.settle(result)
      }
    } finally {
      // Always: a job that failed here must still give back its slot and its
      // exclusive resource, or its conversation and every later job stall.
      this.releaseAwake(job.jobId)
      this.running.set(job.conversationId, Math.max(0, this.runningCount(job.conversationId) - 1))
      this.releaseKey(job)
      this.trimFinished(job.conversationId)
      this.pump(job.conversationId)
      this.announceQueue(job.conversationId)
      this.gates?.poke()
    }
  }

  private async runJob(job: DelegateJob): Promise<void> {
    this.running.set(job.conversationId, this.runningCount(job.conversationId) + 1)
    job.status = 'running'
    job.startedAt = Date.now()
    job.emit({
      type: job.announcedPlace ? 'agent:task-updated' : 'agent:task-started',
      message: `Delegate: ${job.promptHead}`,
      backgroundTask: {
        ...this.task(job),
        status: 'running',
        // Full prompt (not the truncated `promptHead`) — the subagent card shows
        // exactly what the parent asked, same as a Claude/Antigravity spawn.
        subagent: {
          source: 'kleron-delegate',
          prompt: job.params.prompt,
          model: job.model,
          call: job.params.call
        }
      }
    })

    let result = await this.runOnce(job)
    this.recordHop(job, result)

    // Escalate once: a failure or timeout, never a cancellation.
    const next = job.params.escalation
    if (!result.success && next && job.route && !job.controller.signal.aborted) {
      const first = result
      job.model = next.model
      job.route.model = next.model
      job.route.tier = next.tier
      // Jobs waiting for the first model's server needn't wait for this run too.
      if (this.exclusiveKey?.(next.model) !== this.heldKeys.get(job.jobId)) this.releaseKey(job)
      job.emit({
        type: 'agent:task-updated',
        message: `Delegate: ${job.promptHead}`,
        backgroundTask: {
          ...this.task(job),
          status: 'running',
          subagent: { source: 'kleron-delegate', model: job.model }
        }
      })
      result = await this.runOnce(job)
      this.recordHop(job, result)
      // The failed first run still took time and may have cost money.
      result = {
        ...result,
        durationMs: first.durationMs + result.durationMs,
        ...((first.costUsd !== undefined || result.costUsd !== undefined) && {
          costUsd: (first.costUsd ?? 0) + (result.costUsd ?? 0)
        }),
        ...((first.costUnknown || result.costUnknown) && { costUnknown: true })
      }
    }

    if (job.writes.size > 0 && !job.controller.signal.aborted) {
      // The model is done, so the next job for it needn't wait for this.
      this.releaseKey(job)
      try {
        await this.formatWrites(job)
      } catch (err) {
        console.warn(`[delegate] formatting what ${job.jobId} wrote failed:`, err)
      }
    }

    // Writable jobs are first-pass only after checks pass (job OK ≠ correct).
    // Checks run after settle so they never hold the model or block reading the result.
    if (job.params.steering) {
      result = { ...result, steering: job.params.steering, ...this.verdict(job) }
    }
    if (!result.success && job.cancelledWhy) result = { ...result, error: job.cancelledWhy }
    const diff = writtenDiff(this.tagged(job), resolvePath(job.params.cwd ?? ''))
    if (diff) result = { ...result, diff }
    job.status = result.success ? 'done' : 'failed'
    job.finishedAt = Date.now()
    job.result = result
    job.settle(result)
    this.finished(job)
    try {
      job.emit({
        type: 'agent:task-done',
        message: `Delegate: ${job.promptHead}`,
        backgroundTask: {
          ...this.task(job),
          finishedAt: job.finishedAt,
          status: result.success ? 'done' : 'failed',
          ...(!result.success && job.cancelledWhile && { cancelled: job.cancelledWhile }),
          // Merge-friendly: only `result` is new here — the renderer keeps the
          // prompt/model it already learned from `agent:task-started`.
          subagent: {
            source: 'kleron-delegate',
            result: cardResult(result)
          }
        }
      })
    } finally {
      // The result already says its checks are pending, so they must run.
      this.afterWrites(job, result)
    }
  }

  /** What is known about a steered job's quality as it settles, before any checks. */
  private verdict(
    job: DelegateJob
  ): Pick<DelegateRunResult, 'gates' | 'firstPass' | 'checksPending'> {
    const { steering, skipChecks } = job.params
    if (!steering?.writable) {
      return {}
    }
    if (skipChecks) return {}
    const notRun =
      job.writes.size === 0
        ? 'no files written; nothing to gate'
        : !this.checks
          ? 'post-write gates not configured in this host'
          : (this.checks.unavailable?.(job.params) ?? null)
    if (notRun === null) return { checksPending: true }
    // One honest not-run gate instead of silence: first-pass must never count
    // a job's own success as verified.
    return { gates: [{ name: 'checks', passed: false, summary: notRun }], firstPass: false }
  }

  private outcome(result: DelegateRunResult): {
    success: boolean
    doneReason?: string
    calls: number
  } {
    return {
      success: result.success,
      ...(result.perf?.doneReason !== undefined && { doneReason: result.perf.doneReason }),
      calls: result.perf?.calls ?? 1
    }
  }

  /** Queue the checks a settled job owes. A failed or cancelled job owes them too: its files changed. */
  private afterWrites(job: DelegateJob, settled: DelegateRunResult): void {
    if (!this.gates || job.writes.size === 0 || !job.params.steering) return
    const { calls, doneReason } = this.outcome(settled)
    const { projectRoot } = job.params
    const owed: OwedCheck = {
      jobId: job.jobId,
      conversationId: job.conversationId,
      label: this.task(job).label,
      status: settled.success ? 'done' : 'failed',
      startedAt: job.startedAt,
      finishedAt: job.finishedAt ?? Date.now(),
      cwd: resolvePath(job.params.cwd ?? ''),
      ...(projectRoot !== undefined && { projectRoot }),
      writes: this.tagged(job),
      calls,
      ...(doneReason !== undefined && { doneReason })
    }
    if (!settled.checksPending) {
      this.gates.note(owed, owed.cwd)
      return
    }
    job.checked = this.check(owed).then(({ gates, firstPass }) => {
      job.result = { ...settled, gates, ...(firstPass !== undefined && { firstPass }) }
      delete job.result.checksPending
      job.checked = undefined
    })
  }

  /** Take up checks a previous run of the app still owed. */
  restoreChecks(owed: readonly OwedCheck[]): void {
    for (const o of owed) void this.check(o)
  }

  /** Get a finished job's verdict and pass it on. It never flips the job's own success. */
  private async check(
    owed: OwedCheck
  ): Promise<{ gates: SteeringGate[]; firstPass: boolean | undefined }> {
    this.owed.set(owed.jobId, owed)
    this.checksChanged(owed, { state: 'waiting' })
    const gates = (await this.gates?.add(owed, owed.cwd, owed.projectRoot)) ?? []
    this.owed.delete(owed.jobId)
    // Undefined when only unclear checks stand between the job and a pass.
    const clean = computeFirstPass({
      success: owed.status === 'done',
      ...(owed.doneReason !== undefined && { doneReason: owed.doneReason }),
      calls: owed.calls,
      writable: true,
      gates: gates.map((g) => ({ passed: g.passed || g.unclear === true }))
    })
    const firstPass = clean && gates.some((g) => g.unclear) ? undefined : clean

    const reports = this.reports.get(owed.conversationId) ?? new Map<string, SteeringGate[]>()
    reports.set(owed.jobId, gates)
    if (reports.size > REPORTS_PER_CONVERSATION) reports.delete([...reports.keys()][0])
    this.reports.set(owed.conversationId, reports)

    this.checksChanged(owed, { state: checksState(gates), gates })
    if (firstPass !== undefined) {
      try {
        this.checks?.onVerdict?.(owed.jobId, {
          firstPass,
          checksPassed: gates.length > 0 && gates.every((g) => g.passed)
        })
      } catch (err) {
        console.warn('[delegate] onVerdict hook failed:', err)
      }
    }
    return { gates, firstPass }
  }

  private checksChanged(owed: OwedCheck, checks: DelegateChecks): void {
    try {
      this.checks?.onState?.(owed, checks)
    } catch (err) {
      console.warn('[delegate] check state hook failed:', err)
    }
  }

  /** The caller is getting this job's result: its verdict, if in, needs no separate report. */
  private read(job: DelegateJob, result: DelegateRunResult): DelegateRunResult {
    if (result.gates) this.dropReport(job.conversationId, job.jobId)
    return result
  }

  private dropReport(conversationId: string, jobId: string): void {
    const reports = this.reports.get(conversationId)
    reports?.delete(jobId)
    if (reports?.size === 0) this.reports.delete(conversationId)
  }

  /**
   * Verdicts that came in since the agent last heard, as text for its next
   * Kleron tool result. Null when there are none; each is given once.
   */
  takeCheckReport(conversationId: string): string | null {
    const reports = this.reports.get(conversationId)
    if (!reports) return null
    this.reports.delete(conversationId)
    const passed: string[] = []
    const lines: string[] = []
    for (const [jobId, gates] of reports) {
      const state = checksState(gates)
      if (state === 'passed') {
        passed.push(jobId)
        continue
      }
      const details = gates.filter((g) => !g.passed).map((g) => `${g.name}: ${g.summary}`)
      lines.push(`${jobId} ${state}: ${details.join('; ')}`)
    }
    if (passed.length) {
      lines.push(
        `passed: ${passed.join(', ')} (this doesn't show a job did what was asked; its diff does)`
      )
    }
    return `Project checks on finished delegate jobs:\n${lines.join('\n')}`
  }

  /** Hand a terminal job to `onFinished`; a throwing hook never breaks the job. */
  private finished(job: DelegateJob): void {
    if (!this.onFinished || !job.result) return
    try {
      this.onFinished({
        jobId: job.jobId,
        conversationId: job.conversationId,
        promptHead: job.promptHead,
        finishedAt: job.finishedAt ?? Date.now(),
        params: job.params,
        model: job.model,
        ...(job.route && { route: { ...job.route, hops: [...job.route.hops] } }),
        runs: [...job.runs],
        result: job.result,
        cancelled: job.controller.signal.aborted,
        ...(job.result.gates !== undefined && { gates: job.result.gates }),
        ...(job.result.firstPass !== undefined && { firstPass: job.result.firstPass })
      })
    } catch (err) {
      console.warn('[delegate] onFinished hook failed:', err)
    }
  }

  /**
   * Bound what a chat's finished jobs hold. A result nobody has read outlives
   * the read ones, so a session that comes back can still collect it. Past the
   * unread limits a job loses its text but keeps its outcome and file list.
   */
  private trimFinished(conversationId: string): void {
    const read: DelegateJob[] = []
    const unread: DelegateJob[] = []
    for (const job of this.jobs.values()) {
      if (job.conversationId !== conversationId || !job.result) continue
      // Only a run needs these, and a prompt can be large.
      job.params = { conversationId, emit: job.emit, model: job.model, prompt: '' }
      job.runs = []
      ;(job.readSeq ? read : unread).push(job)
    }
    read.sort((a, b) => (b.readSeq ?? 0) - (a.readSeq ?? 0))
    unread.sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0) || b.seq - a.seq)

    let kept = 0
    let chars = 0
    for (const job of unread) {
      if (job.dropped) continue
      kept++
      chars += (job.result?.text.length ?? 0) + (job.result?.diff?.length ?? 0)
      if (kept > UNREAD_RESULTS_KEPT || chars > UNREAD_TEXT_KEPT) this.dropText(job)
    }
    for (const job of [...read.slice(READ_RESULTS_KEPT), ...unread.slice(UNREAD_JOBS_KEPT)]) {
      this.jobs.delete(job.jobId)
    }
  }

  /** Forget a finished job's text. A later wait still gets its outcome, and the files it wrote. */
  private dropText(job: DelegateJob): void {
    if (!job.result) return
    const files = job.result.writtenFiles?.length
      ? ` Files it wrote: ${job.result.writtenFiles.join(', ')}.`
      : ''
    const result: DelegateRunResult = {
      ...job.result,
      text: `This job finished, but its text was dropped to save memory.${files}`
    }
    delete result.diff
    job.dropped = true
    job.result = result
    // The settled promise holds the full text too.
    job.completion = Promise.resolve(result)
    job.settle = () => {}
  }
}
