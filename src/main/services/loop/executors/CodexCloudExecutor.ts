// =============================================================================
// CodexCloudExecutor — async Codex Cloud Task executor (LM-18 / WS13-16).
// =============================================================================
// Implements the shared Executor seam against the LM-16 `codex-cloud` contract
// (`REMOTE_EXEC_CONTRACTS`):
//   dispatch → `codex cloud exec --env <ENV_ID> "<prompt>"`  (prints task URL)
//   poll     → `codex cloud list --json [--env]` / `codex cloud status <id>`
//   apply    → `codex cloud apply <TASK_ID> [--attempt N]`
//   cancel   → no vendor cancel verb — mark local handle cancelled only
//
// Codex flags only — do NOT copy Claude `--bg` / `agents` / `stop` verbs here.
// =============================================================================

import { execFile } from 'child_process'
import { promisify } from 'util'
import { ulid } from 'ulid'
import type {
  ExecHandle,
  ExecStatus,
  ExecStatusKind,
  Executor,
  IterationRecord,
  IterationRecordStatus,
  NodeExecution
} from '../../../../shared/loop'
import { LOOP_EXECUTOR_IDS, remoteExecContract } from '../../../../shared/loop'

const execFileAsync = promisify(execFile)

const CODEX_CLOUD = remoteExecContract('codex', 'codex-cloud')!

/** Vendor status strings from Codex CLI (`PENDING|READY|APPLIED|ERROR`). */
const DEFAULT_STATUS_MAP: Record<string, ExecStatusKind> = {
  pending: 'pending',
  ready: 'done',
  applied: 'done',
  error: 'failed',
  // Defensive aliases seen in third-party docs / older builds.
  completed: 'done',
  failed: 'failed',
  running: 'running',
  in_progress: 'running'
}

const QUOTA_RE =
  /usage\s*limit|rate\s*limit|quota|credits?\s*deplet|UsageLimitReached|CreditsDepleted|UsageLimited/i

const ENV_MISSING_RE =
  /no cloud environments|environment .+ not found|requires? --env|missing.*env/i

export interface CodexCliResult {
  stdout: string
  stderr: string
  exitCode: number
}

/** Injectable Codex CLI surface (production = spawn `codex`). */
export interface CodexCliRunner {
  run(args: string[], opts?: { cwd?: string; timeoutMs?: number }): Promise<CodexCliResult>
}

export interface CodexCloudApplyOpts {
  cwd: string
  remoteId: string
  attempt?: number
}

export interface CodexCloudApplyResult {
  applied: boolean
  filesChanged: string[]
  summary?: string
  error?: string
}

export type CodexCloudApply = (opts: CodexCloudApplyOpts) => Promise<CodexCloudApplyResult>

export interface CodexCloudExecutorDeps {
  cli?: CodexCliRunner
  apply?: CodexCloudApply
  resolveCwd?: () => string
  /** Default Codex Cloud environment id (`--env`). */
  resolveEnvId?: () => string | null
  now?: () => Date
  mintId?: () => string
}

interface CloudTaskRow {
  id: string
  url?: string
  title?: string
  status?: string
  summary?: unknown
  attempt_total?: number
  environment_id?: string
  environment_label?: string
  updated_at?: string
  is_review?: boolean
}

interface JobState {
  handle: ExecHandle
  cwd: string
  envId: string
  status: ExecStatus
  iteration: IterationRecord
  applied: boolean
  attempt?: number
}

function toIterationStatus(kind: ExecStatusKind): IterationRecordStatus {
  if (kind === 'done') return 'done'
  if (kind === 'cancelled') return 'cancelled'
  if (kind === 'failed') return 'failed'
  if (kind === 'pending') return 'awaiting-remote'
  return 'running'
}

function composePrompt(execution: NodeExecution): string {
  const ctx = execution.context
  if (!ctx) return execution.prompt

  const extras: string[] = []
  if (typeof ctx.input === 'string' && ctx.input.trim()) extras.push(ctx.input.trim())
  if (typeof ctx.priorOutput === 'string' && ctx.priorOutput.trim()) {
    extras.push(`Prior output:\n${ctx.priorOutput.trim()}`)
  }
  if (typeof ctx.lastOutput === 'string' && ctx.lastOutput.trim()) {
    extras.push(`Prior output:\n${ctx.lastOutput.trim()}`)
  }
  if (extras.length === 0) return execution.prompt
  return `${execution.prompt}\n\n${extras.join('\n\n')}`
}

function contextString(ctx: Record<string, unknown> | undefined, ...keys: string[]): string {
  if (!ctx) return ''
  for (const key of keys) {
    const v = ctx[key]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return ''
}

function contextNumber(
  ctx: Record<string, unknown> | undefined,
  ...keys: string[]
): number | undefined {
  if (!ctx) return undefined
  for (const key of keys) {
    const v = ctx[key]
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) return Math.floor(v)
    if (typeof v === 'string' && /^\d+$/.test(v.trim())) return Number.parseInt(v.trim(), 10)
  }
  return undefined
}

/** Detect ChatGPT / Codex cloud quota exhaustion (surfaces cleanly for guard notify). */
export function isCodexQuotaExhaustion(message: string): boolean {
  return QUOTA_RE.test(message)
}

/**
 * Parse a Codex Cloud task id from `codex cloud exec` stdout.
 * Success prints a task URL (last path segment = id); TUI uses `Submitted as <id>`.
 */
export function parseCodexCloudTaskId(output: string): string | null {
  const trimmed = output.trim()
  if (!trimmed) return null

  // Prefer JSON when present.
  try {
    const parsed = JSON.parse(trimmed) as { id?: unknown; task_id?: unknown; taskId?: unknown }
    for (const key of ['id', 'task_id', 'taskId'] as const) {
      const v = parsed[key]
      if (typeof v === 'string' && v.trim()) return v.trim()
    }
  } catch {
    // not JSON — fall through
  }

  const submitted = trimmed.match(/Submitted as\s+(\S+)/i)
  if (submitted?.[1]) return stripTaskIdToken(submitted[1])

  // First non-empty line that looks like a URL or bare id (CLI prints `{url}`).
  for (const line of trimmed.split(/\r?\n/)) {
    const t = line.trim()
    if (!t) continue
    if (/^(error|submit failed|failed|usage|rate)/i.test(t)) continue
    if (ENV_MISSING_RE.test(t)) continue
    const id = stripTaskIdToken(t)
    if (id && id.length >= 4 && !/\s/.test(id)) return id
  }
  return null
}

function stripTaskIdToken(raw: string): string {
  const withoutFragment = raw.split('#')[0] ?? raw
  const withoutQuery = withoutFragment.split('?')[0] ?? withoutFragment
  const id = withoutQuery.split('/').filter(Boolean).pop()?.trim() ?? ''
  return id.replace(/[.,;:]+$/, '')
}

/** Map vendor task status onto ExecStatusKind via the LM-16 / CLI status map. */
export function mapCodexCloudStatus(status: string | null | undefined): ExecStatusKind {
  if (!status) return 'pending'
  const key = status.trim().toLowerCase()
  const fromContract = CODEX_CLOUD.statusMap[key] ?? CODEX_CLOUD.statusMap[status.trim()]
  if (fromContract) return fromContract
  if (DEFAULT_STATUS_MAP[key]) return DEFAULT_STATUS_MAP[key]
  // Unknown but present → still in flight.
  return 'running'
}

function parseListJson(stdout: string): CloudTaskRow[] {
  const trimmed = stdout.trim()
  if (!trimmed) return []
  try {
    const parsed = JSON.parse(trimmed) as unknown
    if (Array.isArray(parsed)) {
      return parsed.filter(isTaskRow)
    }
    if (parsed && typeof parsed === 'object') {
      const tasks = (parsed as { tasks?: unknown }).tasks
      if (Array.isArray(tasks)) return tasks.filter(isTaskRow)
    }
  } catch {
    return []
  }
  return []
}

function isTaskRow(row: unknown): row is CloudTaskRow {
  return !!row && typeof row === 'object' && typeof (row as CloudTaskRow).id === 'string'
}

function findTask(rows: CloudTaskRow[], remoteId: string): CloudTaskRow | undefined {
  const key = remoteId.trim().toLowerCase()
  return rows.find(
    (r) =>
      r.id.toLowerCase() === key ||
      r.url?.toLowerCase().includes(key) ||
      stripTaskIdToken(r.url ?? '').toLowerCase() === key
  )
}

function parseStatusCommand(stdout: string, remoteId: string): CloudTaskRow | null {
  const trimmed = stdout.trim()
  if (!trimmed) return null
  try {
    const parsed = JSON.parse(trimmed) as unknown
    if (isTaskRow(parsed)) return parsed
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>
      const status = typeof obj.status === 'string' ? obj.status : undefined
      const id = typeof obj.id === 'string' ? obj.id : remoteId
      if (status)
        return { id, status, title: typeof obj.title === 'string' ? obj.title : undefined }
    }
  } catch {
    // plain text — look for STATUS tokens
  }
  const match = trimmed.match(/\b(PENDING|READY|APPLIED|ERROR)\b/i)
  if (match?.[1]) return { id: remoteId, status: match[1].toUpperCase() }
  return null
}

function defaultResolveCwd(): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { getCurrentProjectPath } = require('../../projectState') as {
    getCurrentProjectPath: () => string | null
  }
  return getCurrentProjectPath() ?? process.cwd()
}

function defaultResolveEnvId(): string | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { settingsService } = require('../../SettingsService') as {
      settingsService: { get: (key: string) => unknown }
    }
    const v = settingsService.get('ouro.codexCloudEnvId')
    return typeof v === 'string' && v.trim() ? v.trim() : null
  } catch {
    return null
  }
}

function buildCliEnv(): NodeJS.ProcessEnv {
  let loginPath: string | null = null
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { resolveLoginShellPATH } = require('../../shells') as {
      resolveLoginShellPATH: () => string | null
    }
    loginPath = resolveLoginShellPATH()
  } catch {
    // vitest / non-electron — fall through to process.env.PATH
  }
  return {
    ...process.env,
    ...(loginPath ? { PATH: loginPath } : {})
  }
}

/** Production Codex CLI runner (`codex` on PATH, login-shell PATH aware). */
export function createCodexCliRunner(
  command = 'codex',
  resolveEnv: () => NodeJS.ProcessEnv = buildCliEnv
): CodexCliRunner {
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

function parseApplyFilesChanged(output: string): string[] {
  const files = new Set<string>()
  for (const line of output.split(/\r?\n/)) {
    const m =
      line.match(/^(?:create mode|delete mode|rename|[\w.]+)\s+\d*\s*(.+)$/i) ||
      line.match(/^\s*[AMDRC]\s+(.+)$/) ||
      line.match(/^(?:Applying patch|Updated)\s+(.+?)(?:\s+with\s+\d+|\s*$)/i)
    if (m?.[1] && !m[1].includes(' ')) {
      files.add(m[1].trim())
    }
    const pathOnly = line.match(/^\s*(?:modified|created|deleted):\s*(.+)$/i)
    if (pathOnly?.[1]) files.add(pathOnly[1].trim())
  }
  return [...files]
}

/**
 * Production apply: `codex cloud apply <TASK_ID>` (git-apply locally).
 * No cancel verb exists — see RemoteExecContract constraints.
 */
export async function applyCodexCloudTask(
  opts: CodexCloudApplyOpts,
  cli: CodexCliRunner = createCodexCliRunner()
): Promise<CodexCloudApplyResult> {
  const args = ['cloud', 'apply', opts.remoteId]
  if (opts.attempt && opts.attempt > 0) {
    args.push('--attempt', String(opts.attempt))
  }
  const result = await cli.run(args, { cwd: opts.cwd, timeoutMs: 120_000 })
  const combined = `${result.stdout}\n${result.stderr}`.trim()

  if (result.exitCode !== 0) {
    const detail = combined || `codex cloud apply exit ${result.exitCode}`
    if (/no diff available/i.test(detail)) {
      return {
        applied: false,
        filesChanged: [],
        summary: 'No diff available for Codex Cloud task',
        error: detail
      }
    }
    return {
      applied: false,
      filesChanged: [],
      summary: 'Failed to apply Codex Cloud task',
      error: detail
    }
  }

  const filesChanged = parseApplyFilesChanged(combined)
  return {
    applied: true,
    filesChanged,
    summary:
      combined.split(/\r?\n/).find((l) => l.trim()) || `Applied Codex Cloud task ${opts.remoteId}`
  }
}

export class CodexCloudExecutor implements Executor {
  readonly id = LOOP_EXECUTOR_IDS.CODEX_CLOUD

  private readonly cli: CodexCliRunner
  private readonly applyFn: CodexCloudApply
  private readonly resolveCwd: () => string
  private readonly resolveEnvId: () => string | null
  private readonly now: () => Date
  private readonly mintId: () => string
  private readonly jobs = new Map<string, JobState>()

  constructor(deps: CodexCloudExecutorDeps = {}) {
    this.cli = deps.cli ?? createCodexCliRunner()
    this.applyFn = deps.apply ?? ((opts) => applyCodexCloudTask(opts, this.cli))
    this.resolveCwd = deps.resolveCwd ?? defaultResolveCwd
    this.resolveEnvId = deps.resolveEnvId ?? defaultResolveEnvId
    this.now = deps.now ?? (() => new Date())
    this.mintId = deps.mintId ?? (() => ulid())
  }

  getIterationRecord(handleId: string): IterationRecord | null {
    return this.jobs.get(handleId)?.iteration ?? null
  }

  async dispatch(execution: NodeExecution): Promise<ExecHandle> {
    const handleId = `${this.id}:${execution.runId}:${execution.nodeId}:${execution.iteration}:${this.mintId()}`
    const handle: ExecHandle = { id: handleId, executorId: this.id }
    const startedAt = this.now()
    const startedIso = startedAt.toISOString()

    const cwd =
      (typeof execution.context?.cwd === 'string' && execution.context.cwd.trim()) ||
      this.resolveCwd()

    const envId =
      contextString(execution.context, 'envId', 'codexEnvId', 'environmentId', 'codexCloudEnvId') ||
      this.resolveEnvId() ||
      ''

    const iteration: IterationRecord = {
      id: this.mintId(),
      runId: execution.runId,
      iteration: execution.iteration,
      nodeId: execution.nodeId,
      nodeKind: 'task',
      startedAt: startedIso,
      status: 'awaiting-remote',
      executorId: this.id
    }
    const status: ExecStatus = { handleId, status: 'pending' }
    const job: JobState = {
      handle,
      cwd,
      envId,
      status,
      iteration,
      applied: false,
      attempt: contextNumber(execution.context, 'attempt', 'attempts')
    }
    this.jobs.set(handleId, job)

    if (execution.signal?.aborted) {
      this.finish(job, 'cancelled', 'Cancelled before dispatch')
      return handle
    }

    if (!envId) {
      this.finish(
        job,
        'failed',
        'Codex Cloud requires --env <ENV_ID>. Set ouro.codexCloudEnvId in Settings or pass context.envId on the Task node.'
      )
      return handle
    }

    const prompt = composePrompt(execution)
    const args = this.buildDispatchArgs(envId, prompt, execution)

    const result = await this.cli.run(args, { cwd, timeoutMs: 60_000 })
    const combined = `${result.stdout}\n${result.stderr}`

    if (isCodexQuotaExhaustion(combined)) {
      // Fail immediately — do not hang/retry. Runtime surfaces error; guards can notify.
      this.finish(
        job,
        'failed',
        `Codex Cloud quota exhausted (notify): ${
          combined
            .trim()
            .split(/\r?\n/)
            .find((l) => l.trim()) || 'usage limit reached'
        }`
      )
      return handle
    }

    if (ENV_MISSING_RE.test(combined) || /Submit failed|submit failed/i.test(combined)) {
      this.finish(
        job,
        'failed',
        combined
          .trim()
          .split(/\r?\n/)
          .find((l) => l.trim()) || 'Codex Cloud submit failed'
      )
      return handle
    }

    const remoteId = parseCodexCloudTaskId(combined)
    if (!remoteId || result.exitCode !== 0) {
      const detail =
        result.exitCode !== 0
          ? result.stderr.trim() || result.stdout.trim() || `exit ${result.exitCode}`
          : 'Could not parse Codex Cloud task id from codex cloud exec output'
      this.finish(job, 'failed', detail)
      return handle
    }

    handle.remoteId = remoteId
    job.handle = handle
    job.status = {
      handleId,
      status: 'pending',
      summary: `Codex Cloud task ${remoteId}`
    }
    job.iteration.status = 'awaiting-remote'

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
    if (
      job.status.status === 'done' ||
      job.status.status === 'failed' ||
      job.status.status === 'cancelled'
    ) {
      return { ...job.status, filesChanged: job.status.filesChanged?.slice() }
    }

    const remoteId = job.handle.remoteId ?? handle.remoteId
    if (!remoteId) {
      this.finish(job, 'failed', 'Missing remoteId for Codex Cloud task')
      return { ...job.status }
    }

    const row = await this.fetchTaskRow(job, remoteId)
    if (!row) {
      // Transient list/status miss — stay pending so the runtime keeps polling.
      job.status = {
        handleId: handle.id,
        status: 'pending',
        summary: job.status.summary || `Codex Cloud task ${remoteId}`
      }
      return { ...job.status }
    }

    const kind = mapCodexCloudStatus(row.status)

    if (kind === 'pending' || kind === 'running') {
      job.status = {
        handleId: handle.id,
        status: kind === 'pending' ? 'pending' : 'running',
        summary: row.title || job.status.summary || `Codex Cloud task ${remoteId}`
      }
      job.iteration.status = 'awaiting-remote'
      return { ...job.status }
    }

    if (kind === 'failed') {
      this.finish(job, 'failed', `Codex Cloud task ${remoteId} failed`)
      return { ...job.status }
    }

    if (kind === 'cancelled') {
      this.finish(job, 'cancelled', 'Codex Cloud task cancelled')
      return { ...job.status }
    }

    // done (READY or APPLIED) — apply once when not already applied.
    if (!job.applied) {
      job.applied = true
      if (row.status?.toLowerCase() === 'applied') {
        this.finish(job, 'done', undefined, {
          summary: row.title || `Codex Cloud task ${remoteId} already applied`,
          output: typeof row.summary === 'string' ? row.summary : undefined,
          exitCode: 0
        })
        return { ...job.status }
      }

      const applied = await this.applyFn({
        cwd: job.cwd,
        remoteId,
        attempt: job.attempt
      })
      const summary = applied.summary || row.title || `Codex Cloud task ${remoteId} completed`
      const hardFail = Boolean(applied.error && !applied.applied)
      // Soft-fail empty diffs (task finished with no changes).
      const softEmpty = !applied.applied && /no diff/i.test(applied.error ?? '')
      this.finish(
        job,
        hardFail && !softEmpty ? 'failed' : 'done',
        hardFail && !softEmpty ? applied.error : undefined,
        {
          summary: softEmpty ? 'Codex Cloud task finished with no diff' : summary,
          output: applied.summary ?? summary,
          filesChanged: applied.filesChanged.length > 0 ? applied.filesChanged : undefined,
          exitCode: hardFail && !softEmpty ? 1 : 0
        }
      )
      return { ...job.status, filesChanged: job.status.filesChanged?.slice() }
    }

    return { ...job.status, filesChanged: job.status.filesChanged?.slice() }
  }

  async cancel(handle: ExecHandle): Promise<void> {
    const job = this.jobs.get(handle.id)
    if (!job) return
    if (
      job.status.status === 'done' ||
      job.status.status === 'failed' ||
      job.status.status === 'cancelled'
    ) {
      return
    }
    // No Codex Cloud cancel verb in LM-16 — stop polling locally; leave remote task.
    this.finish(job, 'cancelled', 'Cancelled locally (Codex Cloud has no cancel verb)')
  }

  private async fetchTaskRow(job: JobState, remoteId: string): Promise<CloudTaskRow | null> {
    const listArgs = ['cloud', 'list', '--json', '--limit', '20']
    if (job.envId) listArgs.push('--env', job.envId)
    const list = await this.cli.run(listArgs, { cwd: job.cwd, timeoutMs: 30_000 })

    if (isCodexQuotaExhaustion(`${list.stdout}\n${list.stderr}`)) {
      this.finish(
        job,
        'failed',
        `Codex Cloud quota exhausted (notify): ${list.stderr.trim() || list.stdout.trim() || 'usage limit'}`
      )
      return null
    }

    if (list.exitCode === 0 || list.stdout.trim()) {
      const row = findTask(parseListJson(list.stdout), remoteId)
      if (row) return row
    }

    // Fallback: single-id status command.
    const status = await this.cli.run(['cloud', 'status', remoteId], {
      cwd: job.cwd,
      timeoutMs: 20_000
    })
    if (status.exitCode !== 0 && !status.stdout.trim()) {
      job.status = {
        handleId: job.handle.id,
        status: 'pending',
        error: status.stderr.trim() || `codex cloud status exit ${status.exitCode}`
      }
      return null
    }
    return parseStatusCommand(status.stdout || status.stderr, remoteId)
  }

  private buildDispatchArgs(envId: string, prompt: string, execution: NodeExecution): string[] {
    const args = ['cloud', 'exec', '--env', envId]

    const attempts = contextNumber(execution.context, 'attempts', 'attemptTotal')
    if (attempts && attempts >= 1 && attempts <= 4) {
      args.push('--attempts', String(attempts))
    }

    const branch = contextString(execution.context, 'branch', 'gitBranch')
    if (branch) args.push('--branch', branch)

    // Prompt is positional QUERY — Codex cloud verbs only (never Claude flags).
    args.push(prompt)
    return args
  }

  private finish(
    job: JobState,
    kind: ExecStatusKind,
    error?: string,
    patch?: Partial<ExecStatus>
  ): void {
    const endedAt = this.now().toISOString()
    job.status = {
      ...job.status,
      ...patch,
      handleId: job.handle.id,
      status: kind
    }
    if (error !== undefined) job.status.error = error
    else if (kind === 'done' || kind === 'cancelled') delete job.status.error

    job.iteration.endedAt = endedAt
    job.iteration.status = toIterationStatus(kind)
    job.iteration.output = job.status.output
    job.iteration.summary = job.status.summary
    job.iteration.tokensUsed = job.status.tokensUsed
    job.iteration.costUsd = job.status.costUsd
    job.iteration.filesChanged = job.status.filesChanged
    job.iteration.error = job.status.error
  }
}

/** Factory with production defaults (real `codex` CLI + cloud apply). */
export function createCodexCloudExecutor(deps: CodexCloudExecutorDeps = {}): CodexCloudExecutor {
  return new CodexCloudExecutor(deps)
}
