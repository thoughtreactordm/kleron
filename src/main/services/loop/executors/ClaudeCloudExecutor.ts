// =============================================================================
// ClaudeCloudExecutor — async Claude `--bg` Task executor (LM-17 / WS13-15).
// =============================================================================
// Implements the shared Executor seam against the LM-16 `claude-local-bg`
// contract (`REMOTE_EXEC_CONTRACTS`):
//   dispatch → `claude --bg "<prompt>"`  (returns promptly; remoteId = short id)
//   poll     → `claude agents --json [--all] [--cwd]`
//   cancel   → `claude stop <short-id>`
//   apply    → merge session worktree under `.claude/worktrees/` (not `claude logs`)
//
// Claude flags only — do NOT copy Codex cloud verbs here.
// True web cloud (`claude --cloud`) is TTY-gated; see wiki `ouro-remote-cli-spike`.
// =============================================================================

import { execFile } from 'child_process'
import { promises as fs } from 'fs'
import path from 'path'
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

const CLAUDE_BG = remoteExecContract('claude', 'claude-local-bg')!

/** Short id printed by `claude --bg` (`backgrounded · ebd0a8b9`). */
const BG_ID_RE = /backgrounded\s*[·•.-]\s*([a-f0-9]{6,})\b/i
const ATTACH_ID_RE = /claude\s+attach\s+([a-f0-9]{6,})\b/i

export interface ClaudeCliResult {
  stdout: string
  stderr: string
  exitCode: number
}

/** Injectable Claude CLI surface (production = spawn `claude`). */
export interface ClaudeCliRunner {
  run(args: string[], opts?: { cwd?: string; timeoutMs?: number }): Promise<ClaudeCliResult>
}

export interface ClaudeBgApplyOpts {
  cwd: string
  remoteId: string
  sessionId?: string
  startedAtMs?: number
}

export interface ClaudeBgApplyResult {
  applied: boolean
  filesChanged: string[]
  summary?: string
  error?: string
  worktreePath?: string
}

export type ClaudeBgApply = (opts: ClaudeBgApplyOpts) => Promise<ClaudeBgApplyResult>

export interface ClaudeCloudExecutorDeps {
  cli?: ClaudeCliRunner
  apply?: ClaudeBgApply
  resolveCwd?: () => string
  now?: () => Date
  mintId?: () => string
  /**
   * Default permission mode for unsupervised loop turns.
   * Background sessions that sit in `blocked` stay `running` per the LM-16 map;
   * prefer bypass so Ouro does not hang on interactive prompts.
   */
  permissionMode?: string
}

interface AgentRow {
  id: string
  sessionId?: string
  state?: string
  status?: string
  kind?: string
  cwd?: string
  name?: string
  startedAt?: number
}

interface JobState {
  handle: ExecHandle
  cwd: string
  status: ExecStatus
  iteration: IterationRecord
  applied: boolean
  startedAtMs: number
  sessionId?: string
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

/** Parse the short session id from `claude --bg` stdout/stderr. */
export function parseBackgroundSessionId(output: string): string | null {
  const bg = output.match(BG_ID_RE)
  if (bg?.[1]) return bg[1].toLowerCase()
  const attach = output.match(ATTACH_ID_RE)
  if (attach?.[1]) return attach[1].toLowerCase()
  return null
}

const CLAUDE_QUOTA_RE =
  /usage\s*limit|rate\s*limit|quota|credits?\s*(too low|deplet|exhaust)|out of (extra )?usage/i

/** Detect Claude subscription usage-limit exhaustion (fail fast; guards can notify). */
export function isClaudeQuotaExhaustion(message: string): boolean {
  return CLAUDE_QUOTA_RE.test(message)
}

/** Map a vendor agent row onto ExecStatusKind via the LM-16 status map. */
export function mapClaudeAgentStatus(row: AgentRow | null | undefined): ExecStatusKind {
  if (!row) return 'pending'
  const map = CLAUDE_BG.statusMap
  const state = row.state?.trim().toLowerCase()
  if (state && map[state]) return map[state]
  const status = row.status?.trim().toLowerCase()
  if (status && map[status]) return map[status]
  // Unknown but present → still in flight.
  return 'running'
}

function parseAgentsJson(stdout: string): AgentRow[] {
  const trimmed = stdout.trim()
  if (!trimmed) return []
  try {
    const parsed = JSON.parse(trimmed) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (row): row is AgentRow =>
        !!row && typeof row === 'object' && typeof (row as AgentRow).id === 'string'
    )
  } catch {
    return []
  }
}

function findAgent(rows: AgentRow[], remoteId: string): AgentRow | undefined {
  const key = remoteId.trim().toLowerCase()
  return rows.find(
    (r) =>
      r.id.toLowerCase() === key ||
      r.sessionId?.toLowerCase() === key ||
      r.sessionId?.toLowerCase().startsWith(`${key}-`)
  )
}

function defaultResolveCwd(): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { getCurrentProjectPath } = require('../../projectState') as {
    getCurrentProjectPath: () => string | null
  }
  return getCurrentProjectPath() ?? process.cwd()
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

/** Production Claude CLI runner (`claude` on PATH, login-shell PATH aware). */
export function createClaudeCliRunner(
  command = 'claude',
  resolveEnv: () => NodeJS.ProcessEnv = buildCliEnv
): ClaudeCliRunner {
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

async function listCandidateWorktrees(
  cwd: string,
  remoteId: string,
  sessionId?: string
): Promise<string[]> {
  const root = path.join(cwd, '.claude', 'worktrees')
  let entries: string[]
  try {
    entries = await fs.readdir(root)
  } catch {
    return []
  }

  const needles = [remoteId, sessionId?.replace(/-/g, ''), sessionId]
    .filter((v): v is string => !!v && v.trim().length > 0)
    .map((v) => v.toLowerCase())

  const scored: Array<{ path: string; score: number; mtime: number }> = []
  for (const name of entries) {
    const full = path.join(root, name)
    let st
    try {
      st = await fs.stat(full)
    } catch {
      continue
    }
    if (!st.isDirectory()) continue
    const lower = name.toLowerCase()
    let score = 0
    for (const needle of needles) {
      if (needle && lower.includes(needle)) score += 10
    }
    // Prefer Claude's agent-* isolation dirs over Kleron wt-* kickoff worktrees.
    if (lower.startsWith('agent-')) score += 2
    scored.push({ path: full, score, mtime: st.mtimeMs })
  }

  scored.sort((a, b) => b.score - a.score || b.mtime - a.mtime)
  // Only auto-pick when we have an id match, or a single recent agent-* dir.
  const matched = scored.filter((s) => s.score >= 10)
  if (matched.length > 0) return matched.map((s) => s.path)
  const agents = scored.filter((s) => path.basename(s.path).toLowerCase().startsWith('agent-'))
  return agents.slice(0, 1).map((s) => s.path)
}

async function gitLines(cwd: string, args: string[]): Promise<string[]> {
  try {
    const { stdout } = await execFileAsync('git', ['-C', cwd, ...args], {
      encoding: 'utf8',
      timeout: 30_000,
      windowsHide: true
    })
    return String(stdout)
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
  } catch {
    return []
  }
}

async function detectChangedFiles(worktreePath: string): Promise<string[]> {
  const files = new Set<string>()
  for (const line of await gitLines(worktreePath, ['diff', '--name-only', 'HEAD'])) {
    files.add(line)
  }
  for (const line of await gitLines(worktreePath, ['diff', '--name-only', '--cached', 'HEAD'])) {
    files.add(line)
  }
  for (const line of await gitLines(worktreePath, ['ls-files', '--others', '--exclude-standard'])) {
    files.add(line)
  }
  return [...files]
}

/**
 * Best-effort apply: locate the session worktree, commit any dirty tree, and
 * merge its branch into the run cwd. No worktree / no changes ⇒ applied:false
 * (still a successful Task — e.g. plan-only replies).
 */
export async function applyClaudeBackgroundSession(
  opts: ClaudeBgApplyOpts
): Promise<ClaudeBgApplyResult> {
  const candidates = await listCandidateWorktrees(opts.cwd, opts.remoteId, opts.sessionId)
  if (candidates.length === 0) {
    return {
      applied: false,
      filesChanged: [],
      summary: 'No Claude session worktree to apply'
    }
  }

  const worktreePath = candidates[0]!
  const filesChanged = await detectChangedFiles(worktreePath)

  // Resolve the worktree branch from `git worktree list --porcelain`.
  let branch: string | undefined
  try {
    const { stdout } = await execFileAsync(
      'git',
      ['-C', opts.cwd, 'worktree', 'list', '--porcelain'],
      { encoding: 'utf8', timeout: 15_000, windowsHide: true }
    )
    const blocks = String(stdout).trim().split(/\n\n+/)
    for (const block of blocks) {
      const lines = block.trim().split('\n')
      let wtPath = ''
      let branchRef = ''
      for (const line of lines) {
        if (line.startsWith('worktree ')) wtPath = line.slice('worktree '.length).trim()
        else if (line.startsWith('branch ')) branchRef = line.slice('branch '.length).trim()
      }
      if (path.resolve(wtPath) === path.resolve(worktreePath) && branchRef) {
        branch = branchRef.replace(/^refs\/heads\//, '')
        break
      }
    }
  } catch {
    // fall through — may still report filesChanged without merge
  }

  if (filesChanged.length === 0 && !branch) {
    return {
      applied: false,
      filesChanged: [],
      worktreePath,
      summary: 'Session worktree had no local changes'
    }
  }

  if (filesChanged.length > 0) {
    // Auto-commit dirty worktree so merge can proceed.
    await execFileAsync('git', ['-C', worktreePath, 'add', '-A'], {
      encoding: 'utf8',
      timeout: 30_000,
      windowsHide: true
    }).catch(() => undefined)
    await execFileAsync(
      'git',
      [
        '-C',
        worktreePath,
        'commit',
        '-m',
        `chore(ouro): claude --bg ${opts.remoteId} session changes`
      ],
      { encoding: 'utf8', timeout: 30_000, windowsHide: true }
    ).catch(() => undefined)
  }

  if (!branch) {
    return {
      applied: false,
      filesChanged,
      worktreePath,
      summary: 'Found changed files but could not resolve worktree branch for merge',
      error: 'missing worktree branch'
    }
  }

  try {
    await execFileAsync('git', ['-C', opts.cwd, 'merge', '--no-edit', branch], {
      encoding: 'utf8',
      timeout: 60_000,
      windowsHide: true
    })
    const mergedFiles =
      filesChanged.length > 0
        ? filesChanged
        : await gitLines(opts.cwd, ['diff', '--name-only', 'HEAD~1..HEAD'])
    return {
      applied: true,
      filesChanged: mergedFiles,
      worktreePath,
      summary: `Merged Claude background worktree branch ${branch}`
    }
  } catch (err) {
    // Abort conflicted merges so the run cwd stays usable.
    await execFileAsync('git', ['-C', opts.cwd, 'merge', '--abort'], {
      encoding: 'utf8',
      timeout: 15_000,
      windowsHide: true
    }).catch(() => undefined)
    const message = err instanceof Error ? err.message : String(err)
    return {
      applied: false,
      filesChanged,
      worktreePath,
      summary: `Failed to merge worktree branch ${branch}`,
      error: message
    }
  }
}

export class ClaudeCloudExecutor implements Executor {
  readonly id = LOOP_EXECUTOR_IDS.CLAUDE_CLOUD

  private readonly cli: ClaudeCliRunner
  private readonly applyFn: ClaudeBgApply
  private readonly resolveCwd: () => string
  private readonly now: () => Date
  private readonly mintId: () => string
  private readonly permissionMode: string
  private readonly jobs = new Map<string, JobState>()

  constructor(deps: ClaudeCloudExecutorDeps = {}) {
    this.cli = deps.cli ?? createClaudeCliRunner()
    this.applyFn = deps.apply ?? applyClaudeBackgroundSession
    this.resolveCwd = deps.resolveCwd ?? defaultResolveCwd
    this.now = deps.now ?? (() => new Date())
    this.mintId = deps.mintId ?? (() => ulid())
    this.permissionMode = deps.permissionMode ?? 'bypassPermissions'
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
      status,
      iteration,
      applied: false,
      startedAtMs: startedAt.getTime()
    }
    this.jobs.set(handleId, job)

    if (execution.signal?.aborted) {
      this.finish(job, 'cancelled', 'Cancelled before dispatch')
      return handle
    }

    const prompt = composePrompt(execution)
    const args = this.buildDispatchArgs(execution, prompt)

    const result = await this.cli.run(args, { cwd, timeoutMs: 30_000 })
    const combined = `${result.stdout}\n${result.stderr}`
    const remoteId = parseBackgroundSessionId(combined)

    if (!remoteId) {
      if (isClaudeQuotaExhaustion(combined)) {
        // Fail immediately — do not hang/retry. Runtime surfaces error; guards can notify.
        this.finish(
          job,
          'failed',
          `Claude usage limit reached (notify): ${
            combined
              .trim()
              .split(/\r?\n/)
              .find((l) => l.trim()) || 'usage limit reached'
          }`
        )
        return handle
      }
      const detail =
        result.exitCode !== 0
          ? result.stderr.trim() || result.stdout.trim() || `exit ${result.exitCode}`
          : 'Could not parse background session id from claude --bg output'
      this.finish(job, 'failed', detail)
      return handle
    }

    handle.remoteId = remoteId
    job.handle = handle
    job.status = {
      handleId,
      status: 'pending',
      summary: `Claude background session ${remoteId}`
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
      this.finish(job, 'failed', 'Missing remoteId for Claude background session')
      return { ...job.status }
    }

    const pollArgs = ['agents', '--json', '--all', '--cwd', job.cwd]
    const result = await this.cli.run(pollArgs, { cwd: job.cwd, timeoutMs: 20_000 })
    if (result.exitCode !== 0 && !result.stdout.trim()) {
      const stderr = result.stderr.trim()
      if (isClaudeQuotaExhaustion(stderr)) {
        this.finish(
          job,
          'failed',
          `Claude usage limit reached (notify): ${stderr || 'usage limit'}`
        )
        return { ...job.status }
      }
      // Transient list failure — stay pending so the runtime keeps polling.
      job.status = {
        handleId: handle.id,
        status: 'pending',
        error: stderr || `claude agents exit ${result.exitCode}`
      }
      return { ...job.status }
    }

    const rows = parseAgentsJson(result.stdout)
    const row = findAgent(rows, remoteId)
    const kind = mapClaudeAgentStatus(row)

    if (row?.sessionId) job.sessionId = row.sessionId

    if (kind === 'pending' || kind === 'running') {
      job.status = {
        handleId: handle.id,
        status: kind,
        summary: row?.name || job.status.summary || `Claude background session ${remoteId}`
      }
      job.iteration.status = 'awaiting-remote'
      return { ...job.status }
    }

    if (kind === 'cancelled') {
      this.finish(job, 'cancelled', 'Claude background session stopped')
      return { ...job.status }
    }

    if (kind === 'failed') {
      this.finish(job, 'failed', `Claude background session ${remoteId} failed`)
      return { ...job.status }
    }

    // done — apply once, then settle.
    if (!job.applied) {
      job.applied = true
      const applied = await this.applyFn({
        cwd: job.cwd,
        remoteId,
        sessionId: job.sessionId ?? row?.sessionId,
        startedAtMs: job.startedAtMs
      })
      const summary =
        applied.summary || row?.name || `Claude background session ${remoteId} completed`
      // Soft-fail apply: plan-only / no worktree still counts as Task done.
      // Hard-fail when we had files but could not merge them into cwd.
      const hardFail = Boolean(applied.error && applied.filesChanged.length > 0 && !applied.applied)
      this.finish(job, hardFail ? 'failed' : 'done', hardFail ? applied.error : undefined, {
        summary,
        output: applied.summary ?? summary,
        filesChanged: applied.filesChanged.length > 0 ? applied.filesChanged : undefined,
        exitCode: hardFail ? 1 : 0
      })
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

    const remoteId = job.handle.remoteId ?? handle.remoteId
    if (remoteId) {
      await this.cli.run(['stop', remoteId], { cwd: job.cwd, timeoutMs: 15_000 })
    }
    this.finish(job, 'cancelled', 'Cancelled')
  }

  private buildDispatchArgs(execution: NodeExecution, prompt: string): string[] {
    const args = ['--bg']

    const ctxMode =
      typeof execution.context?.permissionMode === 'string'
        ? execution.context.permissionMode.trim()
        : ''
    const mode = ctxMode || this.permissionMode
    if (mode) {
      args.push('--permission-mode', mode)
    }

    const model =
      (typeof execution.context?.model === 'string' && execution.context.model.trim()) ||
      (execution.agentId?.startsWith('claude') ? execution.agentId : undefined)
    if (model && model !== 'claude' && model !== 'claude-cloud') {
      // Catalog ids use dots; CLI models use dashes.
      args.push('--model', model.replace(/\./g, '-'))
    }

    if (execution.effort) {
      args.push('--effort', execution.effort)
    }

    const name = typeof execution.context?.name === 'string' ? execution.context.name.trim() : ''
    if (name) args.push('--name', name)

    // Prompt is positional — never `-p` (incompatible with `--bg`).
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

/** Factory with production defaults (real `claude` CLI + worktree apply). */
export function createClaudeCloudExecutor(deps: ClaudeCloudExecutorDeps = {}): ClaudeCloudExecutor {
  return new ClaudeCloudExecutor(deps)
}
