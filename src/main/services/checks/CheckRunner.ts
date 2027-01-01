// Runs a stage's checks as child processes, serialized per directory via a FIFO queue.
// A timeout or cancel kills the whole process tree.
import { createDropRecorder, recordDiagnostic } from '../../diagnostics/record'
import { serializeError } from '@shared/diagnostics'
import { randomBytes } from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { ChildProcess } from '../../platform/process'
import type {
  CheckDefinition,
  CheckResult,
  CheckRun,
  CheckRunCancelReason,
  CheckRunDeletedEvent,
  CheckRunDetail,
  CheckRunListOptions,
  CheckRunTrigger,
  CheckStage,
  ChecksState
} from '../../../shared/checks'
import { isFailedResult, REPORT_DIR_TOKEN, SHARED_CHECKOUT_LABEL } from '../../../shared/checks'
export type { CheckRunListOptions }
import { killProcessGroup } from '../../platform/processTree'
import { buildDigest } from './digest'
import {
  errorExcerpt,
  failureKey,
  freshFailures,
  MAX_FAILURES_KEPT,
  parseCheckOutput
} from './parsers'
import type { CheckRunStore } from './runStore'

const checkDrop = createDropRecorder('checks:probe')

const RAW_LINES = 10

const REPORT_FILE = /\.(xml|sarif|json)$/i

const REPORT_MTIME_SLACK_MS = 2000

const STDOUT_CAP = 32 * 1024 * 1024
const LOG_CAP = 2 * 1024 * 1024

export const PERSISTED_TAIL_CHARS = 16 * 1024

/** Max buffered output returned synchronously on `checks:subscribe-log` (C11). */
const LOG_SNAPSHOT_CAP = 256 * 1024

const RUNS_IN_MEMORY = 20
const DEFAULT_KILL_GRACE_MS = 3000

const CARD_RUNS_SCANNED = 200

const BASELINE_RUNS_SCANNED = 30

const ANSI_BOLD = '\x1b[1m'
const ANSI_DIM = '\x1b[2m'
const ANSI_GREEN = '\x1b[32m'
const ANSI_RED = '\x1b[31m'
const ANSI_YELLOW = '\x1b[33m'
const ANSI_RESET = '\x1b[0m'

function seconds(ms: number | undefined): string {
  return ms === undefined ? '' : ` in ${(ms / 1000).toFixed(1)}s`
}

function outcomeLine(r: CheckResult): string {
  const note = r.note ? ` (${r.note})` : ''
  switch (r.status) {
    case 'passed':
      return `${ANSI_GREEN}✓ ${r.name} passed${seconds(r.durationMs)}${ANSI_RESET}`
    case 'failed':
      return `${ANSI_RED}✗ ${r.name} failed, exit ${r.exitCode ?? 'none'}${seconds(r.durationMs)}${ANSI_RESET}`
    case 'timed-out':
      return `${ANSI_RED}✗ ${r.name} timed out${seconds(r.durationMs)}${ANSI_RESET}`
    case 'error':
      return `${ANSI_RED}✗ ${r.name} could not run${note}${ANSI_RESET}`
    case 'cancelled':
      return `${ANSI_YELLOW}■ ${r.name} cancelled${ANSI_RESET}`
    default:
      return `${ANSI_DIM}– ${r.name} skipped${note}${ANSI_RESET}`
  }
}

export function composeRunLog(run: CheckRun, output: (name: string) => string | null): string {
  let text = `${ANSI_DIM}${run.dir}${ANSI_RESET}\n`
  if (run.sharedCheckout) text += `${ANSI_YELLOW}${SHARED_CHECKOUT_LABEL}${ANSI_RESET}\n`
  for (const r of run.results) {
    if (r.status === 'pending') continue
    const ran = r.startedAt !== undefined && r.status !== 'skipped'
    text += ran ? `\n${ANSI_BOLD}$ ${r.command}${ANSI_RESET}\n` : '\n'

    if (ran) text += output(r.name) ?? ''

    // A check's status settles before its duration is stamped (a failure is summarised in between):
    // its closing line waits for both.
    if (ran && r.finishedAt === undefined) continue
    if (!text.endsWith('\n')) text += '\n'
    text += `${outcomeLine(r)}\n`
  }
  if (run.status === 'failed' && run.digest) {
    text += `\n${ANSI_BOLD}── Summary (${run.dir}) ──${ANSI_RESET}\n${run.digest}\n`
  }
  return text
}

export type SummarizeFailure = (input: {
  check: CheckDefinition
  exitCode: number | null
  excerpt: string
  dir: string
  pmRoot: string
  signal: AbortSignal
}) => Promise<string | null>

export interface CheckRunnerDeps {
  spawn: (command: string, cwd: string) => ChildProcess

  resolveProgram?: (command: string) => string | null | undefined
  loadChecks: (pmRoot: string) => ChecksState

  store?: (pmRoot: string) => CheckRunStore | null
  summarize?: SummarizeFailure

  isSharedCheckout?: (dir: string) => boolean
  killGraceMs?: number
  now?: () => number
}

export interface CheckRunRequest {
  dir: string

  pmRoot: string
  cardId?: string | null

  stage?: CheckStage

  only?: string[]

  sharedCheckout?: boolean

  /** Set each failed check's `fresh`: failures no run that ended before this time had. */
  freshSince?: number

  conversationId?: string | null

  trigger?: CheckRunTrigger

  /**
   * Optional pre-flight check invoked right before a queued run starts executing.
   * Returning false drops the run silently (e.g. a verify run whose card left In Review).
   */
  shouldRun?: () => Promise<boolean> | boolean
}

export interface CheckRunHandle {
  runId: string
  done: Promise<CheckRun>
}

export type CheckRunListener = (run: CheckRun) => void

export type CheckRunDeleteListener = (event: CheckRunDeletedEvent) => void

export type CheckLogChunkListener = (checkName: string, chunk: string) => void

interface ActiveRun {
  run: CheckRun
  done: Promise<CheckRun>
  cancelled: boolean
  deleted?: boolean
  cancelReason?: CheckRunCancelReason

  stop: (() => void) | null
  summaryAbort: AbortController
  freshSince?: number

  liveLog: { name: string; log: TailBuffer } | null
}

interface QueuedRun {
  run: CheckRun
  checks: CheckDefinition[]
  freshSince?: number
  shouldRun?: () => Promise<boolean> | boolean
  done: Promise<CheckRun>
  resolve: (run: CheckRun) => void
  reject: (err: unknown) => void
}

class TailBuffer {
  private chunks: string[] = []
  private length = 0
  truncated = false
  constructor(private readonly cap: number) {}

  append(text: string): void {
    this.chunks.push(text)
    this.length += text.length
    if (this.length > this.cap * 2) this.compact()
  }

  private compact(): void {
    const all = this.chunks.join('')
    const kept = all.length > this.cap ? all.slice(all.length - this.cap) : all
    if (kept.length < all.length) this.truncated = true
    this.chunks = [kept]
    this.length = kept.length
  }

  toString(): string {
    this.compact()
    return this.chunks[0] ?? ''
  }
}

/**
 * The text of a check's `report`: the file, or the report files in the directory, written since
 * the check started. Stale reports from an earlier run (Gradle and Maven leave them behind)
 * don't count.
 */
function readReports(target: string, since: number): string[] {
  const fresh = (file: string): boolean => {
    try {
      return fs.statSync(file).mtimeMs >= since - REPORT_MTIME_SLACK_MS
    } catch (err) {
      checkDrop('CheckRunner.ts:statSync', err)
      return false
    }
  }
  let files: string[]
  try {
    files = fs.statSync(target).isDirectory()
      ? fs
          .readdirSync(target)
          .filter((f) => REPORT_FILE.test(f))
          .map((f) => path.join(target, f))
      : [target]
  } catch (err) {
    checkDrop('CheckRunner.ts:join', err)
    return []
  }
  return files.filter(fresh).flatMap((file) => {
    try {
      return [fs.readFileSync(file, 'utf8')]
    } catch (err) {
      recordDiagnostic({
        level: 'warn',
        tag: 'checks',
        msg: 'could not read a check report',
        data: { file, error: serializeError(err) }
      })
      return []
    }
  })
}

export function isMainCheckout(dir: string): boolean {
  try {
    return fs.statSync(path.join(dir, '.git')).isDirectory()
  } catch (err) {
    checkDrop('CheckRunner.ts:isDirectory', err)
    return false
  }
}

function newRunId(): string {
  return `chk-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`
}

export class CheckRunner {
  private active = new Map<string, ActiveRun>()
  private queues = new Map<string, QueuedRun[]>()
  private draining = new Set<string>()
  private outputs = new Map<string, Map<string, string>>()
  private listeners = new Set<CheckRunListener>()
  private deleteListeners = new Set<CheckRunDeleteListener>()
  private logListeners = new Map<string, Set<CheckLogChunkListener>>()
  private shutDown = false

  constructor(private readonly deps: CheckRunnerDeps) {}

  subscribe(listener: CheckRunListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  subscribeDeleted(listener: CheckRunDeleteListener): () => void {
    this.deleteListeners.add(listener)
    return () => this.deleteListeners.delete(listener)
  }

  current(dir: string): CheckRun | null {
    const active = this.active.get(path.resolve(dir))
    return active ? structuredClone(active.run) : null
  }

  getRun(pmRoot: string, runId: string): CheckRun | null {
    const active = this.activeById(runId)
    if (active) return structuredClone(active.run)
    const queued = this.queuedById(runId)
    if (queued) return structuredClone(queued.run)
    return this.deps.store?.(pmRoot)?.get(runId) ?? null
  }

  getRunWithTails(pmRoot: string, runId: string): CheckRunDetail | null {
    const run = this.getRun(pmRoot, runId)
    if (!run) return null
    const store = this.deps.store?.(pmRoot)
    const tails: Record<string, string> = store?.tails ? { ...store.tails(runId) } : {}
    if (!store?.tails && store) {
      for (const r of run.results) {
        const tail = store.tail(runId, r.name)
        if (tail !== null) tails[r.name] = tail
      }
    }
    const remembered = this.outputs.get(runId)
    if (remembered) {
      for (const [name, text] of remembered) tails[name] = text
    }
    const inFlight = this.activeById(runId)?.liveLog
    if (inFlight) tails[inFlight.name] = inFlight.log.toString()
    return { run, tails }
  }

  /**
   * Subscribe to pushed live output chunks for `runId` (optionally scoped to `checkName`).
   * Registers the listener before capturing the buffer snapshot so no chunks slip in between.
   */
  subscribeLog(
    pmRoot: string,
    runId: string,
    checkName: string | undefined,
    listener: CheckLogChunkListener
  ): { snapshot: string; unsubscribe: () => void } {
    const wrapped: CheckLogChunkListener = checkName
      ? (name, chunk) => {
          if (name === checkName) listener(name, chunk)
        }
      : listener
    let set = this.logListeners.get(runId)
    if (!set) {
      set = new Set()
      this.logListeners.set(runId, set)
    }
    set.add(wrapped)
    const fullSnapshot = checkName
      ? (this.output(pmRoot, runId, checkName) ?? '')
      : (this.log(pmRoot, runId) ?? '')
    const snapshot =
      fullSnapshot.length > LOG_SNAPSHOT_CAP
        ? fullSnapshot.slice(fullSnapshot.length - LOG_SNAPSHOT_CAP)
        : fullSnapshot
    return {
      snapshot,
      unsubscribe: () => {
        const current = this.logListeners.get(runId)
        if (!current) return
        current.delete(wrapped)
        if (current.size === 0) this.logListeners.delete(runId)
      }
    }
  }

  latestForCard(pmRoot: string, cardId: string): CheckRun | null {
    return this.list(pmRoot, { cardId, limit: 1 })[0] ?? null
  }

  output(pmRoot: string, runId: string, checkName: string): string | null {
    const inFlight = this.activeById(runId)?.liveLog
    if (inFlight?.name === checkName) return inFlight.log.toString()
    const live = this.outputs.get(runId)?.get(checkName)
    if (live !== undefined) return live
    return this.deps.store?.(pmRoot)?.tail(runId, checkName) ?? null
  }

  log(pmRoot: string, runId: string): string | null {
    const run = this.getRun(pmRoot, runId)
    return run ? composeRunLog(run, (name) => this.output(pmRoot, runId, name)) : null
  }

  async wait(pmRoot: string, runId: string, ms: number): Promise<CheckRun | null> {
    const active = this.activeById(runId)
    const queued = active ? undefined : this.queuedById(runId)
    const done = active?.done ?? queued?.done
    if (!done) return this.getRun(pmRoot, runId)
    let timer: ReturnType<typeof setTimeout> | undefined
    const timedOut = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ms)))
    const settled = await Promise.race([done, timedOut])
    clearTimeout(timer)
    return settled ?? this.getRun(pmRoot, runId)
  }

  latest(pmRoot: string, dir?: string | null): { cards: CheckRun[]; dir: CheckRun | null } {
    const byCard = new Map<string, CheckRun>()
    const inFlight = [...this.active.values()].map((a) => a.run).filter((r) => r.pmRoot === pmRoot)
    const queued = [...this.queues.values()]
      .flat()
      .map((q) => q.run)
      .filter((r) => r.pmRoot === pmRoot)
    const stored = this.deps.store?.(pmRoot)?.recent(CARD_RUNS_SCANNED) ?? []

    for (const run of [...inFlight, ...queued, ...stored]) {
      if (run.cardId && !byCard.has(run.cardId)) byCard.set(run.cardId, structuredClone(run))
    }
    const resolved = dir ? path.resolve(dir) : null
    const inDir = resolved
      ? (this.current(resolved) ??
        this.queuedForDir(resolved)[0] ??
        this.deps.store?.(pmRoot)?.latestForDir(resolved, 1)[0] ??
        null)
      : null
    return { cards: [...byCard.values()], dir: inDir }
  }

  list(pmRoot: string, opts?: CheckRunListOptions): CheckRun[] {
    const limit = opts?.limit ?? CARD_RUNS_SCANNED
    const resolvedDir = opts?.dir ? path.resolve(opts.dir) : null
    const matches = (r: CheckRun): boolean =>
      r.pmRoot === pmRoot &&
      (!opts?.cardId || r.cardId === opts.cardId) &&
      (!resolvedDir || r.dir === resolvedDir)

    const inFlight = [...this.active.values()].map((a) => a.run).filter(matches)
    const queued = [...this.queues.values()]
      .flat()
      .map((q) => q.run)
      .filter(matches)

    const store = this.deps.store?.(pmRoot)
    const fetchLimit = opts?.cardId && resolvedDir ? CARD_RUNS_SCANNED : limit
    const stored = store
      ? opts?.cardId
        ? store.latestForCard(opts.cardId, fetchLimit).filter(matches)
        : resolvedDir
          ? store.latestForDir(resolvedDir, fetchLimit).filter(matches)
          : store.recent(fetchLimit)
      : []

    const seen = new Set<string>()
    const out: CheckRun[] = []
    for (const run of [...inFlight, ...queued, ...stored]) {
      if (seen.has(run.id)) continue
      seen.add(run.id)
      out.push(structuredClone(run))
      if (out.length >= limit) break
    }
    return out
  }

  start(req: CheckRunRequest): CheckRunHandle {
    if (this.shutDown) throw new Error('Checks are shutting down with the app.')
    // Validate before enqueuing so an invalid call never disrupts an active or queued run.
    const checks = this.selectChecks(req)
    const dir = path.resolve(req.dir)
    const now = this.deps.now ?? Date.now
    const isBusy =
      this.active.has(dir) || this.draining.has(dir) || (this.queues.get(dir)?.length ?? 0) > 0
    const run: CheckRun = {
      id: newRunId(),
      dir,
      pmRoot: req.pmRoot,
      cardId: req.cardId ?? null,
      stage: req.stage ?? 'verify',
      status: isBusy ? 'queued' : 'running',
      sharedCheckout: req.sharedCheckout ?? (this.deps.isSharedCheckout ?? isMainCheckout)(dir),
      startedAt: now(),
      ...(req.conversationId !== undefined && { conversationId: req.conversationId }),
      ...(req.trigger !== undefined && { trigger: req.trigger }),
      results: checks.map((c) => ({
        name: c.name,
        command: c.command,
        parser: c.parser,
        blocking: c.blocking,
        status: 'pending',
        exitCode: null,
        failures: [],
        failureCount: 0
      }))
    }
    if (!isBusy) {
      const active = this.startActive(dir, run, checks, req.freshSince)
      return { runId: run.id, done: active.done }
    }
    let resolve!: (r: CheckRun) => void
    let reject!: (err: unknown) => void
    const done = new Promise<CheckRun>((res, rej) => {
      resolve = res
      reject = rej
    })
    const entry: QueuedRun = {
      run,
      checks,
      freshSince: req.freshSince,
      shouldRun: req.shouldRun,
      done,
      resolve,
      reject
    }
    let queue = this.queues.get(dir)
    if (!queue) {
      queue = []
      this.queues.set(dir, queue)
    }
    queue.push(entry)
    this.emit(run)
    return { runId: run.id, done }
  }

  async run(req: CheckRunRequest): Promise<CheckRun> {
    return this.start(req).done
  }

  cancelById(runId: string, reason: CheckRunCancelReason = 'user'): boolean {
    const active = this.activeById(runId)
    if (active) {
      if (active.cancelled) return false
      this.cancelActive(active, reason)
      return true
    }
    for (const [dir, queue] of this.queues) {
      const idx = queue.findIndex((q) => q.run.id === runId)
      if (idx === -1) continue
      const [entry] = queue.splice(idx, 1)
      if (queue.length === 0) this.queues.delete(dir)
      this.cancelQueuedEntry(entry, reason, true)
      return true
    }
    return false
  }

  /**
   * Remove a run from memory and persistent storage. If the run is still active or
   * queued, cancels it first and suppresses its final persist/emit so it never reappears.
   */
  deleteRun(pmRoot: string, runId: string): boolean {
    let removed = false
    const active = this.activeById(runId)
    if (active && active.run.pmRoot === pmRoot) {
      active.deleted = true
      if (!active.cancelled) this.cancelActive(active, 'user')
      removed = true
    }
    for (const [dir, queue] of this.queues) {
      const idx = queue.findIndex((q) => q.run.id === runId && q.run.pmRoot === pmRoot)
      if (idx === -1) continue
      const [entry] = queue.splice(idx, 1)
      if (queue.length === 0) this.queues.delete(dir)
      const now = this.deps.now ?? Date.now
      entry.run.status = 'cancelled'
      entry.run.cancelReason = 'user'
      entry.run.finishedAt = now()
      entry.run.durationMs = 0
      for (const r of entry.run.results) r.status = 'cancelled'
      entry.resolve(structuredClone(entry.run))
      removed = true
      break
    }
    if (this.outputs.delete(runId)) removed = true
    this.logListeners.delete(runId)
    if (this.deps.store?.(pmRoot)?.delete(runId)) removed = true
    if (removed) this.emitDeleted({ pmRoot, runId })
    return removed
  }

  /** The app is quitting: runs that end now were cut off. */
  get stopping(): boolean {
    return this.shutDown
  }

  shutdown(): void {
    this.shutDown = true
    for (const active of this.active.values()) this.cancelActive(active, 'shutdown')
    for (const [dir, queue] of [...this.queues.entries()]) {
      this.queues.delete(dir)
      for (const entry of queue) this.cancelQueuedEntry(entry, 'shutdown', false)
    }
  }

  private activeById(runId: string): ActiveRun | undefined {
    for (const a of this.active.values()) if (a.run.id === runId) return a
    return undefined
  }

  private queuedById(runId: string): QueuedRun | undefined {
    for (const queue of this.queues.values()) {
      const found = queue.find((q) => q.run.id === runId)
      if (found) return found
    }
    return undefined
  }

  private queuedForDir(dir: string): CheckRun[] {
    return (this.queues.get(dir) ?? []).map((q) => structuredClone(q.run))
  }

  private startActive(
    dir: string,
    run: CheckRun,
    checks: CheckDefinition[],
    freshSince?: number
  ): ActiveRun {
    const active: ActiveRun = {
      run,
      done: Promise.resolve(run),
      cancelled: false,
      stop: null,
      summaryAbort: new AbortController(),
      ...(freshSince !== undefined && { freshSince }),
      liveLog: null
    }
    this.active.set(dir, active)
    active.done = this.execute(active, checks).finally(() => {
      if (this.active.get(dir) === active) this.active.delete(dir)
      void this.drainQueue(dir)
    })
    return active
  }

  private removeQueued(dir: string, entry: QueuedRun): void {
    const queue = this.queues.get(dir)
    if (!queue) return
    const idx = queue.indexOf(entry)
    if (idx !== -1) queue.splice(idx, 1)
    if (queue.length === 0) this.queues.delete(dir)
  }

  private cancelQueuedEntry(
    entry: QueuedRun,
    reason: CheckRunCancelReason,
    persist: boolean
  ): void {
    const now = this.deps.now ?? Date.now
    entry.run.status = 'cancelled'
    entry.run.cancelReason = reason
    entry.run.finishedAt = now()
    entry.run.durationMs = 0
    for (const r of entry.run.results) r.status = 'cancelled'
    if (persist) this.persist(entry.run, new Map())
    this.emit(entry.run)
    this.logListeners.delete(entry.run.id)
    entry.resolve(structuredClone(entry.run))
  }

  private async drainQueue(dir: string): Promise<void> {
    if (this.draining.has(dir)) return
    this.draining.add(dir)
    try {
      while (!this.active.has(dir)) {
        const queue = this.queues.get(dir)
        if (!queue || queue.length === 0) {
          this.queues.delete(dir)
          return
        }
        const next = queue[0]
        if (this.shutDown) {
          this.removeQueued(dir, next)
          this.cancelQueuedEntry(next, 'shutdown', false)
          continue
        }
        let ok = true
        if (next.shouldRun) {
          try {
            ok = await next.shouldRun()
          } catch (err) {
            recordDiagnostic({
              level: 'warn',
              tag: 'checks',
              msg: 'queued check pre-flight check failed; dropping run',
              data: { runId: next.run.id, dir, error: serializeError(err) }
            })
            ok = false
          }
        }
        // Cancelled or removed while awaiting shouldRun().
        const currentQueue = this.queues.get(dir)
        if (!currentQueue || currentQueue[0] !== next) continue
        this.removeQueued(dir, next)
        if (this.shutDown) {
          this.cancelQueuedEntry(next, 'shutdown', false)
          continue
        }
        if (!ok) {
          // Stale verify run (e.g. card left In Review while queued): drop without persisting.
          this.cancelQueuedEntry(next, 'superseded', false)
          continue
        }
        const now = this.deps.now ?? Date.now
        next.run.status = 'running'
        next.run.startedAt = now()
        const active = this.startActive(dir, next.run, next.checks, next.freshSince)
        active.done.then(next.resolve, next.reject)
        return
      }
    } finally {
      this.draining.delete(dir)
    }
  }

  private cancelActive(active: ActiveRun, reason: CheckRunCancelReason): void {
    active.cancelled = true
    active.cancelReason = reason
    active.summaryAbort.abort()
    active.stop?.()
  }

  private selectChecks(req: CheckRunRequest): CheckDefinition[] {
    const state = this.deps.loadChecks(req.pmRoot)
    if (state.status === 'missing') throw new Error('This project has no .kleron/checks.json.')
    if (state.status === 'invalid') throw new Error(`.kleron/checks.json ${state.error}.`)
    const stage = req.stage ?? 'verify'
    let checks = state.checks
    if (req.only?.length) {
      const unknown = req.only.filter((n) => !checks.some((c) => c.name === n))
      if (unknown.length) {
        throw new Error(
          `No check named ${unknown.map((n) => `"${n}"`).join(', ')}. ` +
            `checks.json has: ${checks.map((c) => c.name).join(', ')}.`
        )
      }
      checks = checks.filter((c) => req.only!.includes(c.name))
    } else {
      checks = checks.filter((c) => c.on.includes(stage))
    }
    if (checks.length === 0) throw new Error(`No check in checks.json runs on "${stage}".`)
    return checks
  }

  private emitLogChunk(runId: string, checkName: string, chunk: string): void {
    const set = this.logListeners.get(runId)
    if (!set || set.size === 0) return
    for (const listener of [...set]) {
      try {
        listener(checkName, chunk)
      } catch (err) {
        recordDiagnostic({
          level: 'warn',
          tag: 'checks',
          msg: 'log chunk listener threw',
          data: { runId, check: checkName, error: serializeError(err) }
        })
      }
    }
  }

  private emit(run: CheckRun): void {
    if (this.listeners.size === 0) return
    const copy = structuredClone(run)
    for (const listener of this.listeners) {
      try {
        listener(copy)
      } catch (err) {
        recordDiagnostic({
          level: 'warn',
          tag: 'checks',
          msg: 'run listener threw',
          data: { error: serializeError(err) }
        })
      }
    }
  }

  private emitDeleted(event: CheckRunDeletedEvent): void {
    if (this.deleteListeners.size === 0) return
    for (const listener of this.deleteListeners) {
      try {
        listener(event)
      } catch (err) {
        recordDiagnostic({
          level: 'warn',
          tag: 'checks',
          msg: 'delete listener threw',
          data: { runId: event.runId, error: serializeError(err) }
        })
      }
    }
  }

  private persist(run: CheckRun, logs: Map<string, string>): void {
    if (this.shutDown) return
    const tails: Record<string, string> = {}
    for (const [name, log] of logs) tails[name] = log.slice(-PERSISTED_TAIL_CHARS)
    try {
      this.deps.store?.(run.pmRoot)?.save(run, tails)
    } catch (err) {
      recordDiagnostic({
        level: 'warn',
        tag: 'checks',
        msg: 'could not save check run',
        data: { runId: run.id, pmRoot: run.pmRoot, error: serializeError(err) }
      })
    }
  }

  private remember(runId: string, logs: Map<string, string>): void {
    this.outputs.delete(runId)
    this.outputs.set(runId, logs)
    while (this.outputs.size > RUNS_IN_MEMORY) {
      this.outputs.delete(this.outputs.keys().next().value as string)
    }
  }

  private async execute(active: ActiveRun, checks: CheckDefinition[]): Promise<CheckRun> {
    const { run } = active
    const now = this.deps.now ?? Date.now
    const logs = new Map<string, string>()
    this.remember(run.id, logs)
    this.persist(run, logs)
    this.emit(run)

    let stoppedBy: string | null = null
    for (const [i, check] of checks.entries()) {
      const result = run.results[i]
      if (active.cancelled) {
        result.status = 'cancelled'
        continue
      }
      if (stoppedBy) {
        result.status = 'skipped'
        result.note = `"${stoppedBy}" failed and is blocking: hard`
        continue
      }
      result.status = 'running'
      result.startedAt = now()
      if (!active.deleted) this.emit(run)

      await this.runCheck(active, check, result, logs)

      result.finishedAt = now()
      result.durationMs = result.finishedAt - (result.startedAt ?? result.finishedAt)
      if (!active.deleted) {
        this.persist(run, logs)
        this.emit(run)
      }
      if (isFailedResult(result) && check.blocking === 'hard') stoppedBy = check.name
    }

    run.finishedAt = now()
    run.durationMs = run.finishedAt - run.startedAt
    if (active.cancelled) {
      run.status = 'cancelled'
      run.cancelReason = active.cancelReason ?? 'user'
    } else {
      run.status = run.results.some(isFailedResult) ? 'failed' : 'passed'
    }
    run.digest = buildDigest(run)
    if (active.deleted) {
      this.outputs.delete(run.id)
    } else {
      this.persist(run, logs)
      this.emit(run)
    }
    this.logListeners.delete(run.id)
    return structuredClone(run)
  }

  private async runCheck(
    active: ActiveRun,
    check: CheckDefinition,
    result: CheckResult,
    logs: Map<string, string>
  ): Promise<void> {
    const token = (s: string | undefined): boolean => !!s?.includes(REPORT_DIR_TOKEN)
    if (!token(check.command) && !token(check.report)) {
      return this.execCheck(active, check, result, logs, check.report)
    }
    let reportDir: string
    try {
      reportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-check-'))
    } catch (err) {
      result.status = 'error'
      result.note = `could not make a report folder (${err instanceof Error ? err.message : String(err)})`
      return
    }
    const fill = (s: string): string => s.split(REPORT_DIR_TOKEN).join(reportDir)
    try {
      await this.execCheck(
        active,
        {
          ...check,
          command: fill(check.command),
          ...(check.report && { report: fill(check.report) })
        },
        result,
        logs,
        check.report
      )
    } finally {
      fs.rm(reportDir, { recursive: true, force: true }, (err) => {
        if (err)
          recordDiagnostic({
            level: 'warn',
            tag: 'checks',
            msg: 'could not remove a report folder',
            data: { reportDir, error: serializeError(err) }
          })
      })
    }
  }

  private async execCheck(
    active: ActiveRun,
    check: CheckDefinition,
    result: CheckResult,
    logs: Map<string, string>,

    reportLabel: string | undefined
  ): Promise<void> {
    const { run } = active
    const cwd = path.resolve(run.dir, check.cwd)
    if (!fs.existsSync(cwd)) {
      result.status = 'error'
      result.note = `its cwd "${check.cwd}" does not exist`
      return
    }
    const program = this.deps.resolveProgram?.(check.command)
    if (program === null) {
      result.status = 'error'
      result.note = `"${check.command.split(/\s+/)[0]}" was not found on PATH`
      return
    }

    const stdout = new TailBuffer(STDOUT_CAP)
    const stderr = new TailBuffer(LOG_CAP)
    const log = new TailBuffer(LOG_CAP)
    const flushLog = (): void => {
      logs.set(check.name, log.toString())
      active.liveLog = null
    }
    active.liveLog = { name: check.name, log }

    const spawnedAt = Date.now()
    let child: ChildProcess
    try {
      child = this.deps.spawn(check.command, cwd)
    } catch (err) {
      result.status = 'error'
      result.note = `could not start (${err instanceof Error ? err.message : String(err)})`
      return
    }

    let timedOut = false
    let spawnError: Error | null = null
    let hardKill: ReturnType<typeof setTimeout> | undefined
    let exitSettler: ReturnType<typeof setTimeout> | undefined
    let forceSettle: ReturnType<typeof setTimeout> | undefined
    let settleChild!: (code: number | null) => void
    let childSettled = false
    const finishChild = (code: number | null): void => {
      if (childSettled) return
      childSettled = true
      if (exitSettler) clearTimeout(exitSettler)
      if (forceSettle) clearTimeout(forceSettle)
      settleChild(code)
    }

    const graceMs = this.deps.killGraceMs ?? DEFAULT_KILL_GRACE_MS
    const kill = (): void => {
      killProcessGroup(child, 'SIGTERM')
      hardKill ??= setTimeout(() => {
        killProcessGroup(child, 'SIGKILL')
        // On Windows, a lingering grandchild holding an inherited pipe can keep `close`
        // from firing after the shell exits; close our ends and unblock cancellation.
        child.stdout?.destroy()
        child.stderr?.destroy()
        forceSettle ??= setTimeout(() => finishChild(null), 500)
      }, graceMs)
    }
    active.stop = kill
    const timeout = setTimeout(() => {
      timedOut = true
      kill()
    }, check.timeoutSec * 1000)

    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      if (active.cancelled) return
      stdout.append(chunk)
      log.append(chunk)
      this.emitLogChunk(run.id, check.name, chunk)
    })
    child.stderr?.on('data', (chunk: string) => {
      if (active.cancelled) return
      stderr.append(chunk)
      log.append(chunk)
      this.emitLogChunk(run.id, check.name, chunk)
    })

    const exitCode = await new Promise<number | null>((resolve) => {
      settleChild = resolve
      child.once('error', (err) => {
        spawnError = err
        finishChild(null)
      })
      child.once('exit', (code) => {
        if (!active.cancelled && !timedOut) return
        // Give stdio a brief beat to flush, then destroy pipes if a grandchild holds them open.
        exitSettler ??= setTimeout(() => {
          child.stdout?.destroy()
          child.stderr?.destroy()
          finishChild(code)
        }, 250)
      })
      child.once('close', (code) => finishChild(code))
    })
    clearTimeout(timeout)
    if (hardKill) clearTimeout(hardKill)
    if (exitSettler) clearTimeout(exitSettler)
    if (forceSettle) clearTimeout(forceSettle)
    active.stop = null
    flushLog()
    result.exitCode = exitCode

    if (active.cancelled) {
      result.status = 'cancelled'
      return
    }
    if (spawnError) {
      result.status = 'error'
      result.note = `could not start (${(spawnError as Error).message})`
      return
    }
    if (timedOut) {
      result.status = 'timed-out'
      result.note = `killed after ${check.timeoutSec}s`
    } else if (exitCode === 0) {
      result.status = 'passed'
      return
    } else {
      result.status = 'failed'
    }

    const reports = check.report
      ? readReports(path.resolve(cwd, check.report), spawnedAt)
      : undefined
    if (reports?.length === 0) result.note = `no new report at "${reportLabel}"`
    const parsed = timedOut
      ? null
      : parseCheckOutput(check.parser, {
          stdout: stdout.truncated ? '' : stdout.toString(),
          stderr: stderr.toString(),
          exitCode,
          dir: run.dir,
          ...(reports && { reports }),
          ...(check.match && { match: check.match })
        })
    if (parsed && parsed.total > 0) {
      result.failures = parsed.failures
      result.failureCount = parsed.total
      result.digestSource = 'parsed'
      const all = parsed.all ?? parsed.failures
      result.keys = all.map(failureKey)
      const before = this.earlierResult(active, check.name)
      if (before) {
        const fresh = freshFailures(all, before.keys)
        result.fresh = fresh.slice(0, MAX_FAILURES_KEPT)
        result.freshCount = fresh.length
        result.comparedAt = before.startedAt
      }
      return
    }
    await this.summarizeFailure(active, check, result, log.toString())
  }

  /** What the newest usable earlier run of a check in this folder failed on; null when there is none. */
  private earlierResult(
    active: ActiveRun,
    checkName: string
  ): { keys: string[]; startedAt: number } | null {
    const { freshSince, run } = active
    if (freshSince === undefined) return null
    const earlier =
      this.deps.store?.(run.pmRoot)?.latestForDir(run.dir, BASELINE_RUNS_SCANNED) ?? []
    for (const old of earlier) {
      if (old.id === run.id || (old.finishedAt ?? Infinity) > freshSince) continue
      const result = old.results.find((r) => r.name === checkName)
      const startedAt = result?.startedAt ?? old.startedAt
      if (result?.status === 'passed') return { keys: [], startedAt }
      if (result?.status !== 'failed') continue
      if (result.keys) return { keys: result.keys, startedAt }
      // Runs saved before keys existed: usable when their list wasn't cut.
      if (result.failureCount > 0 && result.failureCount === result.failures.length) {
        return { keys: result.failures.map(failureKey), startedAt }
      }
    }
    return null
  }

  private async summarizeFailure(
    active: ActiveRun,
    check: CheckDefinition,
    result: CheckResult,
    log: string
  ): Promise<void> {
    const excerpt = errorExcerpt(log)
    if (excerpt.length === 0) {
      result.summary = ['(no output)']
      result.digestSource = 'tail'
      return
    }
    if (this.deps.summarize && !active.cancelled) {
      try {
        const summary = await this.deps.summarize({
          check,
          exitCode: result.exitCode,
          excerpt: excerpt.join('\n'),
          dir: active.run.dir,
          pmRoot: active.run.pmRoot,
          signal: active.summaryAbort.signal
        })
        const lines = summary
          ?.split(/\r?\n/)
          .map((l) => l.trimEnd())
          .filter(Boolean)
        if (lines?.length) {
          result.summary = lines
          result.digestSource = 'delegate'
          return
        }
      } catch (err) {
        recordDiagnostic({
          level: 'warn',
          tag: 'checks',
          msg: 'delegate summary failed; keeping the raw error lines',
          data: { runId: active.run.id, check: check.name, error: serializeError(err) }
        })
      }
    }
    result.summary =
      excerpt.length <= RAW_LINES
        ? excerpt
        : [...excerpt.slice(0, RAW_LINES - 3), '…', ...excerpt.slice(-2)]
    result.digestSource = 'tail'
  }
}
