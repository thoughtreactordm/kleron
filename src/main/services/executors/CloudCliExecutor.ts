// =============================================================================
// CloudCliExecutor — the shared half of the vendor-CLI remote executors
// (`ClaudeCloudExecutor` for `claude --bg`, `CodexCloudExecutor` for
// `codex cloud`). It owns the job table, the handle lifecycle (dispatch →
// poll → apply-once → settle, cancel, abort signal) and the CLI runner. Each
// subclass supplies its vendor verbs only: how to submit, how to read the
// remote state back, and how (or whether) to stop it.
// =============================================================================

import { execFile } from '../../platform/process'
import { promisify } from 'util'
import { ulid } from 'ulid'
import type {
  ExecHandle,
  ExecStatus,
  ExecStatusKind,
  Executor,
  ExecutorId,
  ExecutionRequest
} from '../../../shared/executors'
import { resolveLoginShellPATH } from '../../platform'

const execFileAsync = promisify(execFile)

export interface CloudCliResult {
  stdout: string
  stderr: string
  exitCode: number
}

/** Injectable vendor CLI surface (production = spawn the vendor binary). */
export interface CloudCliRunner {
  run(args: string[], opts?: { cwd?: string; timeoutMs?: number }): Promise<CloudCliResult>
}

function buildCliEnv(): NodeJS.ProcessEnv {
  const loginPath = resolveLoginShellPATH()
  return {
    ...process.env,
    ...(loginPath ? { PATH: loginPath } : {})
  }
}

/** Production CLI runner (`command` on PATH, login-shell PATH aware). */
export function createCloudCliRunner(
  command: string,
  resolveEnv: () => NodeJS.ProcessEnv = buildCliEnv
): CloudCliRunner {
  return {
    async run(args, opts = {}) {
      try {
        const { stdout, stderr } = await execFileAsync(command, args, {
          cwd: opts.cwd,
          env: resolveEnv(),
          timeout: opts.timeoutMs ?? 60_000,
          windowsHide: true,
          maxBuffer: 8 * 1024 * 1024,
          encoding: 'utf8'
        })
        return {
          stdout: typeof stdout === 'string' ? stdout : String(stdout),
          stderr: typeof stderr === 'string' ? stderr : String(stderr),
          exitCode: 0
        }
      } catch (err) {
        // surfaced: becomes the CLI result's exitCode/stderr, which callers report
        const e = err as NodeJS.ErrnoException & {
          stdout?: string | Buffer
          stderr?: string | Buffer
          code?: string | number
        }
        const exitCode = typeof e.code === 'number' ? e.code : e.code === 'ENOENT' ? 127 : 1
        return {
          stdout: e.stdout ? String(e.stdout) : '',
          stderr: e.stderr ? String(e.stderr) : e.message || String(err),
          exitCode
        }
      }
    }
  }
}

function defaultResolveCwd(): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { getCurrentProjectPath } = require('../projectState') as {
    getCurrentProjectPath: () => string | null
  }
  return getCurrentProjectPath() ?? process.cwd()
}

/** The first non-blank line of CLI output, or `fallback`. */
export function firstLine(output: string, fallback: string): string {
  return (
    output
      .trim()
      .split(/\r?\n/)
      .find((l) => l.trim()) || fallback
  )
}

/** One dispatched run, as every cloud executor tracks it. */
export interface CloudJob {
  handle: ExecHandle
  cwd: string
  status: ExecStatus
  applied: boolean
}

export interface CloudCliExecutorDeps {
  cli: CloudCliRunner
  resolveCwd?: () => string
  mintId?: () => string
}

const SETTLED: ReadonlySet<ExecStatusKind> = new Set(['done', 'failed', 'cancelled'])

export abstract class CloudCliExecutor<Job extends CloudJob> implements Executor {
  abstract readonly id: ExecutorId
  /** What one remote run is called in summaries (`Codex Cloud task`). */
  protected abstract readonly runNoun: string

  protected readonly cli: CloudCliRunner
  private readonly resolveCwd: () => string
  private readonly mintId: () => string
  private readonly jobs = new Map<string, Job>()

  constructor(deps: CloudCliExecutorDeps) {
    this.cli = deps.cli
    this.resolveCwd = deps.resolveCwd ?? defaultResolveCwd
    this.mintId = deps.mintId ?? (() => ulid())
  }

  /** Extend the base job with the vendor's own fields. */
  protected abstract createJob(base: CloudJob, execution: ExecutionRequest): Job
  /**
   * Submit the run. Returns its remote id, or null after settling the job as
   * failed (bad output, quota, missing config).
   */
  protected abstract submit(job: Job, execution: ExecutionRequest): Promise<string | null>
  /** Read the remote run back and advance the (unsettled) job. */
  protected abstract pollRemote(job: Job, remoteId: string): Promise<ExecStatus>
  /** Stop the remote run, if the vendor can, and settle the job as cancelled. */
  protected abstract stopRemote(job: Job, remoteId: string | undefined): Promise<void>

  async dispatch(execution: ExecutionRequest): Promise<ExecHandle> {
    const handleId = `${this.id}:${execution.runId}:${this.mintId()}`
    const handle: ExecHandle = { id: handleId, executorId: this.id }

    const cwd =
      (typeof execution.context?.cwd === 'string' && execution.context.cwd.trim()) ||
      this.resolveCwd()

    const job = this.createJob(
      { handle, cwd, status: { handleId, status: 'pending' }, applied: false },
      execution
    )
    this.jobs.set(handleId, job)

    if (execution.signal?.aborted) {
      this.finish(job, 'cancelled', 'Cancelled before dispatch')
      return handle
    }

    const remoteId = await this.submit(job, execution)
    if (!remoteId) return handle

    handle.remoteId = remoteId
    job.handle = handle
    job.status = { handleId, status: 'pending', summary: `${this.runNoun} ${remoteId}` }

    const onAbort = (): void => {
      void this.cancel(handle)
    }
    execution.signal?.addEventListener('abort', onAbort, { once: true })

    return handle
  }

  async poll(handle: ExecHandle): Promise<ExecStatus> {
    const job = this.jobs.get(handle.id)
    if (!job) {
      return { handleId: handle.id, status: 'failed', error: `Unknown handle: ${handle.id}` }
    }
    if (SETTLED.has(job.status.status)) return this.snapshot(job)

    const remoteId = job.handle.remoteId ?? handle.remoteId
    if (!remoteId) {
      this.finish(job, 'failed', `Missing remoteId for ${this.runNoun}`)
      return { ...job.status }
    }
    return this.pollRemote(job, remoteId)
  }

  async cancel(handle: ExecHandle): Promise<void> {
    const job = this.jobs.get(handle.id)
    if (!job || SETTLED.has(job.status.status)) return
    await this.stopRemote(job, job.handle.remoteId ?? handle.remoteId)
  }

  /** The job's status, with a copy of its file list. */
  protected snapshot(job: Job): ExecStatus {
    return { ...job.status, filesChanged: job.status.filesChanged?.slice() }
  }

  protected finish(
    job: Job,
    kind: ExecStatusKind,
    error?: string,
    patch?: Partial<ExecStatus>
  ): void {
    job.status = {
      ...job.status,
      ...patch,
      handleId: job.handle.id,
      status: kind
    }
    if (error !== undefined) job.status.error = error
    else if (kind === 'done' || kind === 'cancelled') delete job.status.error
  }
}
