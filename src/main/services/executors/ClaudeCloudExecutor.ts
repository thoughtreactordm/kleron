// Async Claude `--bg` executor. dispatch runs `claude --bg`, poll runs `claude agents --json`,
// cancel runs `claude stop`, apply merges the session worktree under `.claude/worktrees/`. Claude
// flags only; `claude --cloud` is TTY-gated.

import { execFile } from '../../platform/process'
import { promises as fs } from 'fs'
import path from 'path'
import { promisify } from 'util'
import type { ExecStatus, ExecStatusKind, ExecutionRequest } from '../../../shared/executors'
import { EXECUTOR_IDS } from '../../../shared/executors'
import { errorMessage } from '../../../shared/errorStrategy'
import { commitLeftovers, unfinishedWork } from '../../git/WorktreeService'
import {
  CloudCliExecutor,
  createCloudCliRunner,
  firstLine,
  type CloudCliExecutorDeps,
  type CloudJob
} from './CloudCliExecutor'

const execFileAsync = promisify(execFile)

const STATUS_MAP: Record<string, ExecStatusKind> = {
  working: 'running',
  busy: 'running',
  blocked: 'running', // awaiting human — runtime should pause / checkpoint
  done: 'done',
  failed: 'failed',
  stopped: 'cancelled',
  idle: 'done'
}

/** Short id printed by `claude --bg` (`backgrounded · ebd0a8b9`). */
const BG_ID_RE = /backgrounded\s*[·•.-]\s*([a-f0-9]{6,})\b/i
const ATTACH_ID_RE = /claude\s+attach\s+([a-f0-9]{6,})\b/i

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
  /** Set only when the user may have to merge something by hand. */
  unmergedWork?: string
  worktreePath?: string
}

export type ClaudeBgApply = (opts: ClaudeBgApplyOpts) => Promise<ClaudeBgApplyResult>

export interface ClaudeCloudExecutorDeps extends Partial<CloudCliExecutorDeps> {
  resolveCwd: () => string
  apply?: ClaudeBgApply
  now?: () => Date
  /**
   * Default permission mode for unsupervised background turns. Background sessions in `blocked`
   * stay `running`, so prefer bypass so a run does not hang on interactive prompts.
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

interface JobState extends CloudJob {
  startedAtMs: number
  sessionId?: string
}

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

export function mapClaudeAgentStatus(row: AgentRow | null | undefined): ExecStatusKind {
  if (!row) return 'pending'
  const state = row.state?.trim().toLowerCase()
  if (state && STATUS_MAP[state]) return STATUS_MAP[state]
  const status = row.status?.trim().toLowerCase()
  if (status && STATUS_MAP[status]) return STATUS_MAP[status]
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
    // CLI output was not JSON (older CLI or error text): treat as no agents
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

interface SessionWorktrees {
  /** Named after the session, newest first. */
  matched: string[]
  /** `agent-*` folders made since the session started that nothing ties to it. */
  unclaimed: string[]
}

async function findSessionWorktrees(opts: ClaudeBgApplyOpts): Promise<SessionWorktrees> {
  const root = path.join(opts.cwd, '.claude', 'worktrees')
  let entries: string[]
  try {
    entries = await fs.readdir(root)
  } catch {
    // no .claude/worktrees directory: the agent made no worktree
    return { matched: [], unclaimed: [] }
  }

  const needles = [opts.remoteId, opts.sessionId?.replace(/-/g, ''), opts.sessionId]
    .filter((v): v is string => !!v && v.trim().length > 0)
    .map((v) => v.toLowerCase())

  const matched: Array<{ path: string; mtime: number }> = []
  const unclaimed: string[] = []
  for (const name of entries) {
    const full = path.join(root, name)
    let st
    try {
      st = await fs.stat(full)
      // In a folder that is no worktree, git would act on the checkout around it.
      await fs.stat(path.join(full, '.git'))
    } catch {
      // not a worktree, or gone since readdir; skip it
      continue
    }
    if (!st.isDirectory()) continue
    const lower = name.toLowerCase()
    if (needles.some((needle) => lower.includes(needle))) {
      matched.push({ path: full, mtime: st.mtimeMs })
    } else if (lower.startsWith('agent-') && st.birthtimeMs >= (opts.startedAtMs ?? 0)) {
      unclaimed.push(full)
    }
  }
  matched.sort((x, y) => y.mtime - x.mtime)
  return { matched: matched.map((m) => m.path), unclaimed }
}

async function gitOutput(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    timeout: 30_000,
    windowsHide: true
  })
  return String(stdout).trim()
}

async function gitLines(cwd: string, args: string[]): Promise<string[]> {
  try {
    return (await gitOutput(cwd, args))
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
  } catch {
    // git failed (not a repo or worktree gone): treat as no changed files
    return []
  }
}

/** The worktree's short commit id if it has commits the checkout lacks. Throws if git can't tell. */
async function newCommitId(worktreePath: string, checkout: string): Promise<string | undefined> {
  const tip = await gitOutput(worktreePath, ['rev-parse', 'HEAD'])
  const newest = await gitOutput(checkout, ['rev-list', '-n', '1', tip, '--not', 'HEAD'])
  return newest ? gitOutput(worktreePath, ['rev-parse', '--short', tip]) : undefined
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
  const { matched, unclaimed } = await findSessionWorktrees(opts)
  if (matched.length === 0) {
    // Never guess: an unclaimed worktree can belong to another session that is still working.
    const names = unclaimed.map((p) => path.basename(p)).join(', ')
    const unmergedWork = names
      ? `Nothing merged: no worktree is named after this session. If its work is in one of these, merge it yourself: ${names}`
      : undefined
    return {
      applied: false,
      filesChanged: [],
      summary: unmergedWork ?? 'No Claude session worktree to apply',
      unmergedWork
    }
  }

  const worktreePath = matched[0]!
  const filesChanged = await detectChangedFiles(worktreePath)
  const notMerged = (error: string, nextStep: string): ClaudeBgApplyResult => ({
    applied: false,
    filesChanged,
    worktreePath,
    summary: "The session's work was not merged",
    error,
    unmergedWork: `Nothing merged: the session's work is still in ${worktreePath}. ${nextStep}`
  })

  // Before the branch lookup: a rebase detaches HEAD, which would read as nothing to merge.
  try {
    const unfinished = await unfinishedWork(worktreePath)
    if (unfinished) {
      return notMerged(unfinished.error, `${unfinished.error} Then merge it yourself.`)
    }
  } catch (err) {
    const error = `Git could not read the worktree: ${errorMessage(err).trim()}`
    return notMerged(error, `Merge it yourself. ${error}`)
  }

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
    // fall through: without a branch, the check below still reports new commits
  }

  // Even with no `filesChanged`: that list is also empty when git could not read the worktree.
  try {
    await commitLeftovers(
      worktreePath,
      `chore(kleron): claude --bg ${opts.remoteId} session changes`
    )
  } catch (err) {
    const error = `Git could not commit the session's changes: ${errorMessage(err).trim()}`
    return notMerged(error, `Commit and merge it yourself. ${error}`)
  }

  if (!branch) {
    let commit: string | undefined
    try {
      commit = await newCommitId(worktreePath, opts.cwd)
    } catch (err) {
      const error = `Git could not tell whether it has new commits: ${errorMessage(err).trim()}`
      return notMerged(error, `Check it yourself. ${error}`)
    }
    if (commit) {
      return notMerged(
        'missing worktree branch',
        `It ends at commit ${commit}, with no branch checked out. To keep it, run "git branch <name> ${commit}", then merge that branch.`
      )
    }
    return {
      applied: false,
      filesChanged: [],
      worktreePath,
      summary: 'Session worktree had no local changes'
    }
  }

  try {
    const [before] = await gitLines(opts.cwd, ['rev-parse', 'HEAD'])
    await execFileAsync('git', ['-C', opts.cwd, 'merge', '--no-edit', branch], {
      encoding: 'utf8',
      timeout: 60_000,
      windowsHide: true
    })
    const [after] = await gitLines(opts.cwd, ['rev-parse', 'HEAD'])
    if (before === after) {
      return {
        applied: false,
        filesChanged: [],
        worktreePath,
        summary: 'Session worktree had no changes to merge'
      }
    }
    const mergedFiles =
      filesChanged.length > 0
        ? filesChanged
        : await gitLines(opts.cwd, ['diff', '--name-only', `${before}..${after}`])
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
    }).catch(() => undefined) // no merge in progress to abort: nothing to undo
    const message = err instanceof Error ? err.message : String(err)
    return {
      applied: false,
      filesChanged,
      worktreePath,
      summary: `Failed to merge worktree branch ${branch}`,
      error: message,
      unmergedWork: `Nothing merged: Git could not merge ${branch}. Its work is still in ${worktreePath}, so merge it yourself.`
    }
  }
}

export class ClaudeCloudExecutor extends CloudCliExecutor<JobState> {
  readonly id = EXECUTOR_IDS.CLAUDE_CLOUD
  protected readonly runNoun = 'Claude background session'

  private readonly applyFn: ClaudeBgApply
  private readonly now: () => Date
  private readonly permissionMode: string

  constructor(deps: ClaudeCloudExecutorDeps) {
    super({ ...deps, cli: deps.cli ?? createCloudCliRunner('claude') })
    this.applyFn = deps.apply ?? applyClaudeBackgroundSession
    this.now = deps.now ?? (() => new Date())
    this.permissionMode = deps.permissionMode ?? 'bypassPermissions'
  }

  protected createJob(base: CloudJob): JobState {
    return { ...base, startedAtMs: this.now().getTime() }
  }

  protected async submit(job: JobState, execution: ExecutionRequest): Promise<string | null> {
    const args = this.buildDispatchArgs(execution, execution.prompt)

    const result = await this.cli.run(args, { cwd: job.cwd, timeoutMs: 30_000 })
    const combined = `${result.stdout}\n${result.stderr}`
    const remoteId = parseBackgroundSessionId(combined)
    if (remoteId) return remoteId

    if (isClaudeQuotaExhaustion(combined)) {
      // Fail immediately — do not hang/retry. Runtime surfaces error; guards can notify.
      this.finish(
        job,
        'failed',
        `Claude usage limit reached (notify): ${firstLine(combined, 'usage limit reached')}`
      )
      return null
    }
    const detail =
      result.exitCode !== 0
        ? result.stderr.trim() || result.stdout.trim() || `exit ${result.exitCode}`
        : 'Could not parse background session id from claude --bg output'
    this.finish(job, 'failed', detail)
    return null
  }

  protected async pollRemote(job: JobState, remoteId: string): Promise<ExecStatus> {
    const handleId = job.handle.id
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
        handleId,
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
        handleId,
        status: kind,
        summary: row?.name || job.status.summary || `Claude background session ${remoteId}`
      }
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
        unmergedWork: applied.unmergedWork,
        exitCode: hardFail ? 1 : 0
      })
    }

    return this.snapshot(job)
  }

  protected async stopRemote(job: JobState, remoteId: string | undefined): Promise<void> {
    if (remoteId) {
      await this.cli.run(['stop', remoteId], { cwd: job.cwd, timeoutMs: 15_000 })
    }
    this.finish(job, 'cancelled', 'Cancelled')
  }

  private buildDispatchArgs(execution: ExecutionRequest, prompt: string): string[] {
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
}
