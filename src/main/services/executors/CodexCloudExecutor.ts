// =============================================================================
// CodexCloudExecutor — async Codex Cloud executor (LM-18 / WS13-16).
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

import type { ExecStatus, ExecStatusKind, ExecutionRequest } from '../../../shared/executors'
import { EXECUTOR_IDS, remoteExecContract } from '../../../shared/executors'
import {
  CloudCliExecutor,
  createCloudCliRunner,
  firstLine,
  type CloudCliExecutorDeps,
  type CloudCliRunner,
  type CloudJob
} from './CloudCliExecutor'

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

export interface CodexCloudExecutorDeps extends Partial<CloudCliExecutorDeps> {
  apply?: CodexCloudApply
  /** Default Codex Cloud environment id (`--env`). */
  resolveEnvId?: () => string | null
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

interface JobState extends CloudJob {
  envId: string
  attempt?: number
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
    // CLI output was not JSON: treat as no tasks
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

export function defaultResolveEnvId(getSetting?: (key: string) => unknown): string | null {
  try {
    let v: unknown
    if (getSetting) {
      v = getSetting('artifacts.codexCloudEnvId')
    } else {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { settingsService } = require('../SettingsService') as {
        settingsService: { get: (key: string) => unknown }
      }
      v = settingsService.get('artifacts.codexCloudEnvId')
    }
    return typeof v === 'string' && v.trim() ? v.trim() : null
  } catch {
    // settings service unavailable (e.g. in tests): no env id configured
    return null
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
  cli: CloudCliRunner = createCloudCliRunner('codex')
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

export class CodexCloudExecutor extends CloudCliExecutor<JobState> {
  readonly id = EXECUTOR_IDS.CODEX_CLOUD
  protected readonly runNoun = 'Codex Cloud task'

  private readonly applyFn: CodexCloudApply
  private readonly resolveEnvId: () => string | null

  constructor(deps: CodexCloudExecutorDeps = {}) {
    super({ ...deps, cli: deps.cli ?? createCloudCliRunner('codex') })
    this.applyFn = deps.apply ?? ((opts) => applyCodexCloudTask(opts, this.cli))
    this.resolveEnvId = deps.resolveEnvId ?? defaultResolveEnvId
  }

  protected createJob(base: CloudJob, execution: ExecutionRequest): JobState {
    const envId =
      contextString(execution.context, 'envId', 'codexEnvId', 'environmentId', 'codexCloudEnvId') ||
      this.resolveEnvId() ||
      ''
    return { ...base, envId, attempt: contextNumber(execution.context, 'attempt', 'attempts') }
  }

  protected async submit(job: JobState, execution: ExecutionRequest): Promise<string | null> {
    if (!job.envId) {
      this.finish(
        job,
        'failed',
        'Codex Cloud requires --env <ENV_ID>. Set the Codex Cloud environment id in Settings.'
      )
      return null
    }

    const args = this.buildDispatchArgs(job.envId, execution.prompt, execution)

    const result = await this.cli.run(args, { cwd: job.cwd, timeoutMs: 60_000 })
    const combined = `${result.stdout}\n${result.stderr}`

    if (isCodexQuotaExhaustion(combined)) {
      // Fail immediately — do not hang/retry. Runtime surfaces error; guards can notify.
      this.finish(
        job,
        'failed',
        `Codex Cloud quota exhausted (notify): ${firstLine(combined, 'usage limit reached')}`
      )
      return null
    }

    if (ENV_MISSING_RE.test(combined) || /Submit failed|submit failed/i.test(combined)) {
      this.finish(job, 'failed', firstLine(combined, 'Codex Cloud submit failed'))
      return null
    }

    const remoteId = parseCodexCloudTaskId(combined)
    if (!remoteId || result.exitCode !== 0) {
      const detail =
        result.exitCode !== 0
          ? result.stderr.trim() || result.stdout.trim() || `exit ${result.exitCode}`
          : 'Could not parse Codex Cloud task id from codex cloud exec output'
      this.finish(job, 'failed', detail)
      return null
    }
    return remoteId
  }

  protected async pollRemote(job: JobState, remoteId: string): Promise<ExecStatus> {
    const handleId = job.handle.id
    const row = await this.fetchTaskRow(job, remoteId)
    if (!row) {
      // Transient list/status miss — stay pending so the runtime keeps polling.
      job.status = {
        handleId,
        status: 'pending',
        summary: job.status.summary || `Codex Cloud task ${remoteId}`
      }
      return { ...job.status }
    }

    const kind = mapCodexCloudStatus(row.status)

    if (kind === 'pending' || kind === 'running') {
      job.status = {
        handleId,
        status: kind === 'pending' ? 'pending' : 'running',
        summary: row.title || job.status.summary || `Codex Cloud task ${remoteId}`
      }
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
    }

    return this.snapshot(job)
  }

  protected async stopRemote(job: JobState): Promise<void> {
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

  private buildDispatchArgs(envId: string, prompt: string, execution: ExecutionRequest): string[] {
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
}
