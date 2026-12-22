// DelegateJobService — live-only, in-memory registry of delegate jobs (WS7-2).
//
// Mirrors the BackgroundTask philosophy: the source of truth is the live run,
// nothing is persisted. An orchestrator starts a job (returns immediately with a
// jobId), then blocks on `await` for the structured result — Kleron cannot "wake"
// a CLI orchestrator, so await is a blocking MCP call, not a notification.
//
// Concurrency is capped per conversation (excess queue FIFO); completed results
// are retained (capped) so a late await still resolves. The class is electron-free
// — the real runner (`runDelegate`, which pulls in providers/wiki/settings) is
// INJECTED so the queue/await/retention logic is unit-testable with a fake.
// See [[delegator-design]] (Q3, Q7).
//
// Routed jobs (WS23-8) carry their route: a failure or timeout reruns ONCE on
// the escalation model, each run is recorded as a hop, and the route rides the
// task-* events for the tier badge.
//
// Every job reaching a terminal state is handed to the injected `onFinished`
// hook — the route log (WS23-9) — with each runner call it made.

import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import type { DelegateRouteInfo, RouteDecision } from '../../../shared/delegate/route'
import type { BackgroundTask, StreamEvent, SubagentStep } from '../../../shared/streamEvents'
import type { DelegateRunResult } from './runnerCore'
import type { OllamaRuntimeOverride } from '../../../shared/ollamaRuntime'
import type { DelegateEscalation } from './router/resolveDelegate'

/** Emit a synthetic StreamEvent for the job's conversation (agentId/timestamp added by the consumer). */
export type DelegateEmit = (partial: Omit<StreamEvent, 'agentId' | 'timestamp'>) => void

/**
 * Blocking permission gate forwarded from the parent conversation so eligible
 * delegates can invoke companion widget MCP tools under standard approval
 * gates — never silently auto-approved (WS55-7).
 */
export type DelegateDecisionFn = (req: {
  toolName: string
  toolInput: Record<string, unknown>
  message: string
}) => Promise<{ behavior: 'allow' | 'deny'; message?: string }>

/** The runner the service drives — real impl is `runDelegate` from `./index`. */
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
  /** Forwards the delegate's own activity live; see `onStep` in `run()`. */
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
}) => Promise<DelegateRunResult>

export type DelegateJobStatus = 'queued' | 'running' | 'done' | 'failed'

export interface DelegateJobParams {
  conversationId: string
  /** Emits the job's task-* lifecycle events; captured for the async terminal event. */
  emit: DelegateEmit
  /** Parent conversation approval gate for companion widget MCP tools (WS55-7). */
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
  /** The `kleron_delegate` arguments without the prompt, saved with the job so it can run again. */
  call?: Record<string, unknown>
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
}

export type DelegateJobFinished = (record: DelegateJobRecord) => void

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
  /**
   * Marks this process's ids (`dlg-<boot>-<n>`). `seq` restarts at 1 with the
   * app, and the chat stores each job's card by conversation and job id, so a
   * bare counter would hand a new job the stored result of an older one.
   */
  private readonly boot = randomBytes(4).readUInt32BE(0).toString(36).padStart(4, '0').slice(-4)

  /** jobId of each running job that holds an exclusive resource, and the resource's key. */
  private heldKeys = new Map<string, string>()

  /**
   * `exclusiveKey` names a resource only one job may use at a time, or returns
   * undefined for a job that shares nothing. A local Ollama server is one: it
   * serves a single slot, and overlapping jobs evict each other's prompt cache.
   */
  constructor(
    private readonly runner: DelegateRunner,
    private readonly onFinished?: DelegateJobFinished,
    private readonly exclusiveKey?: (model: string) => string | undefined
  ) {}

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
    this.pump(params.conversationId, jobId)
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
   * Block until the job finishes (or the await timeout elapses). Returns the
   * job's `DelegateRunResult`, a `DelegateAwaitTimeout` when the wait ends first
   * (not a failure of the job), or null when the job is unknown for this
   * conversation. An await timeout does NOT cancel the job — a later
   * await/status still sees it (the job self-terminates at its own wall-clock).
   */
  async await(
    conversationId: string,
    jobId: string,
    timeoutSeconds?: number
  ): Promise<DelegateRunResult | null> {
    const job = this.jobs.get(jobId)
    if (!job || job.conversationId !== conversationId) return null
    if (job.result) return this.markRead(job, job.result)

    const session = this.sessions.get(conversationId)
    const timeoutMs =
      typeof timeoutSeconds === 'number' && timeoutSeconds > 0
        ? timeoutSeconds * 1000
        : DEFAULT_JOB_TIMEOUT_MS
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<DelegateAwaitTimeout>((resolve) => {
      timer = setTimeout(() => {
        const status = job.status === 'queued' ? 'queued' : 'running'
        const seconds = Math.round(timeoutMs / 1000)
        resolve({
          success: false,
          text: '',
          model: job.model,
          durationMs: Date.now() - job.startedAt,
          stillRunning: true,
          status,
          error:
            `Still ${status} after waiting ${seconds}s: the wait ended, the job did not. ` +
            'Await it again.'
        })
      }, timeoutMs)
      timer.unref?.()
    })
    try {
      const result = await Promise.race([job.completion, timeout])
      const listening = this.sessions.get(conversationId) === session
      return listening && !isAwaitTimeout(result) ? this.markRead(job, result) : result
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
      return job && job.conversationId === conversationId ? this.snapshot(job) : null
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

  /** Brand-qualified models of every queued or running job, across conversations (WS20-13). */
  activeModels(): string[] {
    return Array.from(this.jobs.values())
      .filter((j) => j.status === 'queued' || j.status === 'running')
      .map((j) => j.model)
  }

  /**
   * Abort one job. Queued jobs settle immediately as cancelled; running jobs
   * abort their runner signal and settle when the runner returns. Already-
   * terminal jobs are a no-op. Returns false when the job is unknown for this
   * conversation.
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
      this.finished(job)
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
   * Cancel every unfinished job of a conversation (the user's Stop, or
   * `kleron_delegate_cancel` with no jobId) via `cancel`. Unlike
   * `clearConversation` the jobs stay registered, so an `await` still returns
   * their cancelled result. Queued jobs leave the queue here, synchronously, so
   * none starts when a running one frees its slot. `scope: 'queued'` leaves
   * running jobs to finish and cancels only the ones still waiting for a slot.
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

  /** Drop a conversation's jobs (session end) — aborts anything in flight. */
  clearConversation(conversationId: string): void {
    // Cancel first, so open waits settle and the cards stop saying "Queued".
    this.cancelAll(conversationId)
    for (const [jobId, job] of this.jobs) {
      if (job.conversationId === conversationId) this.jobs.delete(jobId)
    }
    this.queues.delete(conversationId)
    this.running.delete(conversationId)
    this.earlier.delete(conversationId)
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
      ...(job.result?.writtenFiles?.length && { writtenFiles: job.result.writtenFiles })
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
    return result
  }

  private async callRunner(job: DelegateJob): Promise<DelegateRunResult> {
    const startedAt = Date.now()
    try {
      // It can wait in the queue long after its chat moved on. Never run it somewhere else.
      if (job.announcedPlace && job.params.cwd && !existsSync(job.params.cwd)) {
        throw new Error(`The folder this job was started in no longer exists: ${job.params.cwd}`)
      }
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
        signal: job.controller.signal,
        // The delegate's activity rides the same rail Claude-native and
        // Antigravity children use: `agent:task-updated` + `subagentStep`,
        // which the background-tasks store accumulates and `SubagentDetail`
        // renders. `subagent` is omitted deliberately — the prompt already
        // went out on `agent:task-started` and the renderer merges by id, so
        // re-sending it per step is wasted IPC (mirrors `routeSubagentStep`).
        onStep: (step) =>
          job.emit({
            type: 'agent:task-updated',
            message: `Delegate: ${job.promptHead}`,
            backgroundTask: { ...this.task(job), status: 'running' },
            subagentStep: step
          })
      })
      // Echo the override only on the hop it applied to: an escalation off Ollama drops it.
      return job.params.runtime && job.model.startsWith('ollama:')
        ? { ...result, runtime: job.params.runtime }
        : result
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
      this.running.set(job.conversationId, Math.max(0, this.runningCount(job.conversationId) - 1))
      this.releaseKey(job)
      this.trimFinished(job.conversationId)
      this.pump(job.conversationId)
      this.announceQueue(job.conversationId)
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

    if (!result.success && job.cancelledWhy) result = { ...result, error: job.cancelledWhy }
    job.status = result.success ? 'done' : 'failed'
    job.finishedAt = Date.now()
    job.result = result
    job.settle(result)
    this.finished(job)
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
        cancelled: job.controller.signal.aborted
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
      chars += job.result?.text.length ?? 0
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
    job.dropped = true
    job.result = result
    // The settled promise holds the full text too.
    job.completion = Promise.resolve(result)
    job.settle = () => {}
  }
}
