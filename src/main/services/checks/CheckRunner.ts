// =============================================================================
import { recordDiagnostic } from '../../diagnostics/record'
import { serializeError, createRepeatCollapser } from '@shared/diagnostics'
import { randomBytes } from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { ChildProcess } from '../../platform/process'
import type {
  CheckDefinition,
  CheckResult,
  CheckRun,
  CheckStage,
  ChecksState
} from '../../../shared/checks'
import { isFailedResult, REPORT_DIR_TOKEN, SHARED_CHECKOUT_LABEL } from '../../../shared/checks'
import { killProcessGroup } from '../../platform/processTree'
import { buildDigest } from './digest'
import { errorExcerpt, parseCheckOutput } from './parsers'
import type { CheckRunStore } from './runStore'

const checkDrops = createRepeatCollapser(60_000)
function checkDrop(context: string, err?: unknown, data?: Record<string, unknown>): void {
  const { report, repeats } = checkDrops(context, Date.now())
  if (!report) return
  recordDiagnostic({
    level: 'debug',
    tag: 'checks:probe',
    msg: 'a best-effort probe failed; using the fallback',
    data: {
      context,
      ...data,
      ...(repeats ? { repeats } : {}),
      ...(err !== undefined ? { error: serializeError(err) } : {})
    }
  })
}

const RAW_LINES = 10

const REPORT_FILE = /\.(xml|sarif|json)$/i

const REPORT_MTIME_SLACK_MS = 2000

const STDOUT_CAP = 32 * 1024 * 1024
const LOG_CAP = 2 * 1024 * 1024

export const PERSISTED_TAIL_CHARS = 16 * 1024

const RUNS_IN_MEMORY = 20
const DEFAULT_KILL_GRACE_MS = 3000

const CARD_RUNS_SCANNED = 200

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
}

export type CheckRunListener = (run: CheckRun) => void

interface ActiveRun {
  run: CheckRun
  done: Promise<CheckRun>
  cancelled: boolean

  stop: (() => void) | null
  summaryAbort: AbortController

  liveLog: { name: string; log: TailBuffer } | null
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
  private outputs = new Map<string, Map<string, string>>()
  private listeners = new Set<CheckRunListener>()
  private shutDown = false

  constructor(private readonly deps: CheckRunnerDeps) {}

  subscribe(listener: CheckRunListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  current(dir: string): CheckRun | null {
    const active = this.active.get(path.resolve(dir))
    return active ? structuredClone(active.run) : null
  }

  getRun(pmRoot: string, runId: string): CheckRun | null {
    for (const a of this.active.values()) if (a.run.id === runId) return structuredClone(a.run)
    return this.deps.store?.(pmRoot)?.get(runId) ?? null
  }

  latestForCard(pmRoot: string, cardId: string): CheckRun | null {
    return this.deps.store?.(pmRoot)?.latestForCard(cardId, 1)[0] ?? null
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
    if (!active) return this.getRun(pmRoot, runId)
    let timer: ReturnType<typeof setTimeout> | undefined
    const timedOut = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ms)))
    const settled = await Promise.race([active.done, timedOut])
    clearTimeout(timer)
    return settled ?? structuredClone(active.run)
  }

  latest(pmRoot: string, dir?: string | null): { cards: CheckRun[]; dir: CheckRun | null } {
    const byCard = new Map<string, CheckRun>()
    const inFlight = [...this.active.values()].map((a) => a.run).filter((r) => r.pmRoot === pmRoot)
    const stored = this.deps.store?.(pmRoot)?.recent(CARD_RUNS_SCANNED) ?? []

    for (const run of [...inFlight, ...stored]) {
      if (run.cardId && !byCard.has(run.cardId)) byCard.set(run.cardId, structuredClone(run))
    }
    const resolved = dir ? path.resolve(dir) : null
    const inDir = resolved
      ? (this.current(resolved) ?? this.deps.store?.(pmRoot)?.latestForDir(resolved, 1)[0] ?? null)
      : null
    return { cards: [...byCard.values()], dir: inDir }
  }

  async run(req: CheckRunRequest): Promise<CheckRun> {
    if (this.shutDown) throw new Error('Checks are shutting down with the app.')
    const dir = path.resolve(req.dir)
    const previous = this.active.get(dir)
    if (previous) {
      this.cancelActive(previous)
      await previous.done
    }
    const checks = this.selectChecks(req)

    const raced = this.active.get(dir)
    if (raced) {
      this.cancelActive(raced)
      await raced.done
    }

    const now = this.deps.now ?? Date.now
    const run: CheckRun = {
      id: newRunId(),
      dir,
      pmRoot: req.pmRoot,
      cardId: req.cardId ?? null,
      stage: req.stage ?? 'verify',
      status: 'running',
      sharedCheckout: req.sharedCheckout ?? (this.deps.isSharedCheckout ?? isMainCheckout)(dir),
      startedAt: now(),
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
    const active: ActiveRun = {
      run,
      done: Promise.resolve(run),
      cancelled: false,
      stop: null,
      summaryAbort: new AbortController(),
      liveLog: null
    }
    this.active.set(dir, active)
    active.done = this.execute(active, checks).finally(() => {
      if (this.active.get(dir) === active) this.active.delete(dir)
    })
    return active.done
  }

  cancel(dir: string): boolean {
    const active = this.active.get(path.resolve(dir))
    if (!active) return false
    this.cancelActive(active)
    return true
  }

  shutdown(): void {
    this.shutDown = true
    for (const active of this.active.values()) this.cancelActive(active)
  }

  private activeById(runId: string): ActiveRun | undefined {
    for (const a of this.active.values()) if (a.run.id === runId) return a
    return undefined
  }

  private cancelActive(active: ActiveRun): void {
    active.cancelled = true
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
      this.emit(run)

      await this.runCheck(active, check, result, logs)

      result.finishedAt = now()
      result.durationMs = result.finishedAt - (result.startedAt ?? result.finishedAt)
      this.persist(run, logs)
      this.emit(run)
      if (isFailedResult(result) && check.blocking === 'hard') stoppedBy = check.name
    }

    run.finishedAt = now()
    run.durationMs = run.finishedAt - run.startedAt
    run.status = active.cancelled
      ? 'cancelled'
      : run.results.some(isFailedResult)
        ? 'failed'
        : 'passed'
    run.digest = buildDigest(run)
    this.persist(run, logs)
    this.emit(run)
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
    const kill = (): void => {
      killProcessGroup(child, 'SIGTERM')
      hardKill ??= setTimeout(
        () => killProcessGroup(child, 'SIGKILL'),
        this.deps.killGraceMs ?? DEFAULT_KILL_GRACE_MS
      )
    }
    active.stop = kill
    const timeout = setTimeout(() => {
      timedOut = true
      kill()
    }, check.timeoutSec * 1000)

    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      stdout.append(chunk)
      log.append(chunk)
    })
    child.stderr?.on('data', (chunk: string) => {
      stderr.append(chunk)
      log.append(chunk)
    })

    const exitCode = await new Promise<number | null>((resolve) => {
      child.once('error', (err) => {
        spawnError = err
        resolve(null)
      })

      child.once('close', (code) => resolve(code))
    })
    clearTimeout(timeout)
    if (hardKill) clearTimeout(hardKill)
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
      return
    }
    await this.summarizeFailure(active, check, result, log.toString())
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
