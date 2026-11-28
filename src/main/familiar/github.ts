// familiar/github.ts — the host's own GitHub access (spec-familiar §13 Q3, §9).
// Before a run that may push, `gh auth status` must pass, or the run is blocked
// with a notice. The host's token is `gh auth token`, falling back to the
// `familiar.githubToken` secret; it is for the host's checks and watchers and
// is never put in an agent's environment. Granted pushes and PRs use your
// ambient git and gh auth. Electron-free.

import { execFile } from 'child_process'
import type { SecretsService } from '../services/SecretsService'
import type { RunPullRequest } from '../../shared/familiar/types'

const GH_TIMEOUT_MS = 15_000

export type GhAuthResult = { ok: true } | { ok: false; error: string }

function gh(
  args: string[],
  cwd: string,
  maxBuffer = 1024 * 1024,
  stdin?: string
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'gh',
      args,
      {
        cwd,
        timeout: GH_TIMEOUT_MS,
        maxBuffer,
        windowsHide: true,
        env: { ...process.env, GH_PROMPT_DISABLED: '1' }
      },
      (err, stdout, stderr) => {
        if (err) reject(Object.assign(err, { stdout: String(stdout), stderr: String(stderr) }))
        else resolve({ stdout: String(stdout), stderr: String(stderr) })
      }
    )
    if (stdin !== undefined) child.stdin?.end(stdin)
  })
}

/**
 * Run `gh <args>` in `cwd` on your own auth, with `stdin` piped in (a
 * `--body-file -`). Throws gh's complaint. A squad ask's Send runs it (§6.2).
 */
export async function runGh(args: string[], cwd: string, stdin?: string): Promise<string> {
  try {
    return (await gh(args, cwd, undefined, stdin)).stdout
  } catch (err) {
    throw new Error(`gh ${args.slice(0, 2).join(' ')} failed: ${ghError(err)}`)
  }
}

/** The first line of gh's complaint, or why gh didn't run. */
function ghError(err: unknown): string {
  const e = err as NodeJS.ErrnoException & { stderr?: string; killed?: boolean }
  if (e.code === 'ENOENT') return 'the GitHub CLI (gh) is not installed'
  if (e.killed) return 'gh did not answer in time'
  const line = e.stderr
    ?.split('\n')
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith('github.com'))
  return line || e.message || 'gh is not signed in'
}

/** `gh auth status`, run in the project so a `GH_HOST` it sets applies. */
export async function ghAuthStatus(projectRoot: string): Promise<GhAuthResult> {
  try {
    await gh(['auth', 'status'], projectRoot)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: ghError(err) }
  }
}

/** The newest PR, in any state, whose head is `branch`; null when there's none. */
export async function findPullRequest(
  projectRoot: string,
  branch: string
): Promise<{ pr: RunPullRequest | null; error: string | null }> {
  try {
    const { stdout } = await gh(
      [
        'pr',
        'list',
        '--head',
        branch,
        '--state',
        'all',
        '--json',
        'number,url,state,title',
        '--limit',
        '1'
      ],
      projectRoot
    )
    const [pr] = JSON.parse(stdout || '[]') as RunPullRequest[]
    return { pr: pr ?? null, error: null }
  } catch (err) {
    return { pr: null, error: ghError(err) }
  }
}

/** The host's GitHub token: `gh auth token`, then the stored secret, else null. */
export async function resolveGitHubToken(
  secrets: Pick<SecretsService, 'get'>,
  cwd: string = process.cwd()
): Promise<string | null> {
  try {
    const token = (await gh(['auth', 'token'], cwd)).stdout.trim()
    if (token) return token
  } catch {
    // Fall through to the stored token.
  }
  return secrets.get('familiar.githubToken').trim() || null
}

// ── The `ci` event source (spec-familiar-p3 §4.4) ────────────────────────────

/** One GitHub Actions workflow run, as the `ci` source reads it. */
export interface WorkflowRun {
  id: number
  name: string
  workflowId: number
  headBranch: string
  headSha: string
  /** `queued`, `in_progress`, `completed`. */
  status: string
  /** Set once completed: `success`, `failure`, `timed_out`, `cancelled`, … */
  conclusion: string | null
  url: string
  attempt: number
  updatedAt: number
  pullRequests: number[]
}

/** A conditional read: `notModified` when the ETag still matched, which costs no rate limit. */
export type WorkflowRunsResult =
  | { ok: true; notModified: true }
  | { ok: true; notModified: false; etag: string | null; runs: WorkflowRun[] }
  | { ok: false; error: string }

const RUNS_PER_POLL = 50

/** A failed log longer than this is cut off by gh's buffer; the source keeps only its tail anyway. */
const FAILED_LOG_MAX_BYTES = 32 * 1024 * 1024

/** Split `gh api --include` output into its status, headers and body. */
export function parseGhInclude(out: string): {
  status: number
  headers: Record<string, string>
  body: string
} {
  const text = out.replace(/\r\n/g, '\n')
  const split = text.indexOf('\n\n')
  const head = split < 0 ? text : text.slice(0, split)
  const body = split < 0 ? '' : text.slice(split + 2)
  const [statusLine = '', ...lines] = head.split('\n')
  const status = Number(/^HTTP\/[\d.]+\s+(\d{3})/.exec(statusLine)?.[1] ?? 0)
  const headers: Record<string, string> = {}
  for (const line of lines) {
    const colon = line.indexOf(':')
    if (colon > 0) headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim()
  }
  return { status, headers, body }
}

function toWorkflowRun(r: Record<string, unknown>): WorkflowRun {
  const prs = Array.isArray(r.pull_requests) ? (r.pull_requests as { number?: unknown }[]) : []
  return {
    id: Number(r.id),
    name: String(r.name ?? r.display_title ?? 'workflow'),
    workflowId: Number(r.workflow_id),
    headBranch: String(r.head_branch ?? ''),
    headSha: String(r.head_sha ?? ''),
    status: String(r.status ?? ''),
    conclusion: r.conclusion == null ? null : String(r.conclusion),
    url: String(r.html_url ?? ''),
    attempt: Number(r.run_attempt ?? 1),
    updatedAt: Date.parse(String(r.updated_at ?? '')) || 0,
    pullRequests: prs.map((p) => Number(p.number)).filter((n) => Number.isFinite(n))
  }
}

/**
 * The repo's newest workflow runs, with `If-None-Match` so an unchanged list
 * comes back as `notModified`. Runs in the project so `{owner}/{repo}` is its remote.
 */
export async function listWorkflowRuns(
  projectRoot: string,
  etag: string | null
): Promise<WorkflowRunsResult> {
  const args = [
    'api',
    '--include',
    ...(etag ? ['-H', `If-None-Match: ${etag}`] : []),
    `repos/{owner}/{repo}/actions/runs?per_page=${RUNS_PER_POLL}`
  ]
  let out: string
  try {
    out = (await gh(args, projectRoot)).stdout
  } catch (err) {
    // gh may exit non-zero on a 304; its output still says so.
    const stdout = String((err as { stdout?: unknown }).stdout ?? '')
    if (parseGhInclude(stdout).status === 304) return { ok: true, notModified: true }
    return { ok: false, error: ghError(err) }
  }
  const res = parseGhInclude(out)
  if (res.status === 304) return { ok: true, notModified: true }
  try {
    const parsed = JSON.parse(res.body || '{}') as { workflow_runs?: Record<string, unknown>[] }
    return {
      ok: true,
      notModified: false,
      etag: res.headers.etag ?? null,
      runs: (parsed.workflow_runs ?? []).map(toWorkflowRun)
    }
  } catch {
    return { ok: false, error: 'GitHub sent workflow runs gh could not read' }
  }
}

// ── The `gh-inbound` event source (spec-familiar-p3 §4.4) ────────────────────

/** One issue or PR on the repo, as the `gh-inbound` source reads it. */
export interface InboundItem {
  /** `owner/repo`, from the item's own repository URL. */
  repo: string
  number: number
  kind: 'issue' | 'pr'
  title: string
  author: string
  /** `OWNER`, `MEMBER`, `CONTRIBUTOR`, `NONE`, … */
  association: string
  labels: string[]
  body: string
  url: string
  createdAt: number
}

export type InboundItemsResult =
  | { ok: true; notModified: true }
  | { ok: true; notModified: false; etag: string | null; items: InboundItem[] }
  | { ok: false; error: string }

const INBOUND_PER_POLL = 30

export function toInboundItem(r: Record<string, unknown>): InboundItem {
  const repoUrl = String(r.repository_url ?? '')
  const labels = Array.isArray(r.labels) ? (r.labels as ({ name?: unknown } | string)[]) : []
  const user = (r.user ?? {}) as { login?: unknown }
  return {
    repo: /\/repos\/([^/]+\/[^/]+)$/.exec(repoUrl)?.[1] ?? '',
    number: Number(r.number),
    kind: r.pull_request ? 'pr' : 'issue',
    title: String(r.title ?? ''),
    author: String(user.login ?? ''),
    association: String(r.author_association ?? 'NONE'),
    labels: labels.map((l) => (typeof l === 'string' ? l : String(l.name ?? ''))).filter(Boolean),
    body: String(r.body ?? ''),
    url: String(r.html_url ?? ''),
    createdAt: Date.parse(String(r.created_at ?? '')) || 0
  }
}

/**
 * The repo's newest issues and PRs, newest first (the issues endpoint lists
 * both), with `If-None-Match` so an unchanged list comes back as `notModified`.
 */
export async function listInboundItems(
  projectRoot: string,
  etag: string | null
): Promise<InboundItemsResult> {
  const args = [
    'api',
    '--include',
    ...(etag ? ['-H', `If-None-Match: ${etag}`] : []),
    `repos/{owner}/{repo}/issues?state=all&sort=created&direction=desc&per_page=${INBOUND_PER_POLL}`
  ]
  let out: string
  try {
    out = (await gh(args, projectRoot)).stdout
  } catch (err) {
    const stdout = String((err as { stdout?: unknown }).stdout ?? '')
    if (parseGhInclude(stdout).status === 304) return { ok: true, notModified: true }
    return { ok: false, error: ghError(err) }
  }
  const res = parseGhInclude(out)
  if (res.status === 304) return { ok: true, notModified: true }
  try {
    const parsed = JSON.parse(res.body || '[]') as Record<string, unknown>[]
    return {
      ok: true,
      notModified: false,
      etag: res.headers.etag ?? null,
      items: (Array.isArray(parsed) ? parsed : []).map(toInboundItem)
    }
  } catch {
    return { ok: false, error: 'GitHub sent issues gh could not read' }
  }
}

/** The signed-in gh user's login, which Familiar's own PRs and your issues carry. */
export async function ghViewer(projectRoot: string): Promise<string> {
  try {
    const login = (await gh(['api', 'user', '--jq', '.login'], projectRoot)).stdout.trim()
    if (login) return login
  } catch (err) {
    throw new Error(ghError(err))
  }
  throw new Error('gh returned no signed-in user')
}

// ── The `release` event source (spec-familiar-p3 §4.4) ───────────────────────

/** One published GitHub release, as the `release` source reads it. */
export interface PublishedRelease {
  tag: string
  name: string
  url: string
  publishedAt: number
}

const RELEASES_PER_POLL = 20

/**
 * The repo's newest published releases (drafts skipped). Empty when the
 * project isn't on GitHub or gh can't read it: tags still work without it.
 */
export async function listReleases(projectRoot: string): Promise<PublishedRelease[]> {
  let out: string
  try {
    out = (
      await gh(
        [
          'release',
          'list',
          '--limit',
          String(RELEASES_PER_POLL),
          '--json',
          'tagName,name,isDraft,publishedAt'
        ],
        projectRoot
      )
    ).stdout
  } catch {
    return []
  }
  try {
    const parsed = JSON.parse(out || '[]') as Record<string, unknown>[]
    const published = (Array.isArray(parsed) ? parsed : []).filter((r) => !r.isDraft && r.tagName)
    if (!published.length) return []
    const slug = (
      await gh(['repo', 'view', '--json', 'url', '--jq', '.url'], projectRoot).catch(() => ({
        stdout: ''
      }))
    ).stdout.trim()
    return published.map((r) => {
      const tag = String(r.tagName)
      return {
        tag,
        name: String(r.name ?? ''),
        url: slug ? `${slug}/releases/tag/${encodeURIComponent(tag)}` : '',
        publishedAt: Date.parse(String(r.publishedAt ?? '')) || 0
      }
    })
  } catch {
    return []
  }
}

/** The failed steps' log of a workflow run (`gh run view --log-failed`); '' when gh has none. */
export async function failedRunLog(projectRoot: string, runId: number): Promise<string> {
  try {
    const args = ['run', 'view', String(runId), '--log-failed']
    return (await gh(args, projectRoot, FAILED_LOG_MAX_BYTES)).stdout
  } catch (err) {
    return `(The log could not be read: ${ghError(err)}.)`
  }
}
