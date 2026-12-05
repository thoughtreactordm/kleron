// =============================================================================
// GitHub Issues Tracker Adapter — Pull-only (`gh` CLI primary + REST PAT fallback)
// =============================================================================
// Implements TrackerAdapter (spec-kanban-v2 §5.2, V15).
// Strictly pull-only (`gh issue view`, `gh search issues`, `gh auth status`,
// and GET REST API endpoints): never mutates remote GitHub issues.
// Electron-free with injectable `runGh`, `fetch`, and token getter.
// =============================================================================

import type {
  NormalizedSubtask,
  NormalizedTicket,
  TicketStatusCategory,
  TrackerConnectionTestResult,
  TrackerRef
} from '../../../shared/trackers'
import { runGh, type RunGhFn } from '../../util/ghCli'
import {
  TrackerError,
  trackerErrorToConnectionResult,
  trackerHttpError,
  trackerNetworkError,
  trackerNotConfiguredError,
  type TrackerAdapter
} from './types'

export type GitHubFetchFn = (input: string | URL, init?: RequestInit) => Promise<Response>

export interface GitHubAdapterOptions {
  /** Reads optional fallback Personal Access Token (`trackers.github.token`). */
  getToken: () => string | Promise<string>
  /** Optional working directory passed to `gh` CLI commands. */
  getCwd?: () => string | undefined
  /** Injectable `gh` CLI runner (defaults to shared `runGh`). */
  runGhImpl?: RunGhFn
  /** Injectable fetch implementation (defaults to `globalThis.fetch`). */
  fetchImpl?: GitHubFetchFn
  /** Injectable clock for deterministic `fetchedAt` timestamps in tests. */
  now?: () => Date
}

export interface ParsedGitHubIssueRef {
  owner: string
  repo: string
  number: number
}

const GITHUB_API_BASE = 'https://api.github.com'
const DEFAULT_SEARCH_LIMIT = 25

const OWNER_PATTERN = '[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?'
const REPO_PATTERN = '[A-Za-z0-9._-]+'
const ISSUE_NUMBER_PATTERN = '[1-9]\\d*'

const SHORTHAND_RE = new RegExp(
  `^(${OWNER_PATTERN})\\/(${REPO_PATTERN})#(${ISSUE_NUMBER_PATTERN})$`
)
const ISSUE_PATH_RE = new RegExp(
  `^\\/(${OWNER_PATTERN})\\/(${REPO_PATTERN})\\/issues\\/(${ISSUE_NUMBER_PATTERN})(?:\\/)?$`
)
const REPO_API_URL_RE = new RegExp(`\\/repos\\/(${OWNER_PATTERN})\\/(${REPO_PATTERN})$`)

const IN_PROGRESS_LABEL_RE = /\b(?:in[\s-_]*progress|wip|doing|active)\b/i

const FENCE_RE = /^\s*(```|~~~)/
const CHECKLIST_ITEM_RE = /^\s*[-*+]\s+\[([ xX])\]\s+(.+?)\s*$/
const INLINE_ISSUE_URL_RE = new RegExp(
  `https?:\\/\\/(?:www\\.)?github\\.com\\/(${OWNER_PATTERN})\\/(${REPO_PATTERN})\\/issues\\/(${ISSUE_NUMBER_PATTERN})(?:[/?#][^\\s)]*)?`
)
const INLINE_CROSS_REPO_RE = new RegExp(
  `(?<![A-Za-z0-9._/-])(${OWNER_PATTERN})\\/(${REPO_PATTERN})#(${ISSUE_NUMBER_PATTERN})(?!\\d)`
)
const INLINE_SAME_REPO_RE = /(?<![A-Za-z0-9#])#([1-9]\d*)(?!\d)/

const GH_ISSUE_VIEW_FIELDS = 'number,title,body,state,labels,assignees,updatedAt,url'
const GH_ISSUE_SEARCH_FIELDS = 'number,title,body,state,labels,assignees,updatedAt,url,repository'

interface GhLabelRaw {
  name?: string
}

interface GhUserRaw {
  login?: string
  name?: string
}

interface GhIssueRaw {
  number?: number
  title?: string
  body?: string | null
  state?: string
  labels?: Array<GhLabelRaw | string>
  assignees?: GhUserRaw[]
  updatedAt?: string
  url?: string
  repository?: {
    nameWithOwner?: string
    name?: string
    owner?: { login?: string }
  }
}

interface GitHubRestIssueRaw {
  number?: number
  title?: string
  body?: string | null
  state?: string
  labels?: Array<GhLabelRaw | string>
  assignee?: GhUserRaw | null
  assignees?: GhUserRaw[]
  updated_at?: string
  html_url?: string
  repository_url?: string
  pull_request?: unknown
}

interface GitHubRestSearchResponseRaw {
  items?: GitHubRestIssueRaw[]
}

function buildIssueUrl(owner: string, repo: string, number: number): string {
  return `https://github.com/${owner}/${repo}/issues/${number}`
}

function buildIssueKey(owner: string, repo: string, number: number): string {
  return `${owner}/${repo}#${number}`
}

function isGitHubHost(hostname: string): boolean {
  const lower = hostname.toLowerCase()
  return lower === 'github.com' || lower === 'www.github.com'
}

/** Parse a GitHub issue URL or `owner/repo#42` shorthand into `{ owner, repo, number }`. */
export function parseGitHubIssueInput(raw: string): ParsedGitHubIssueRef | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  const shortMatch = SHORTHAND_RE.exec(trimmed)
  if (shortMatch) {
    return {
      owner: shortMatch[1],
      repo: shortMatch[2],
      number: Number(shortMatch[3])
    }
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  if (!isGitHubHost(parsed.hostname)) return null

  const pathMatch = ISSUE_PATH_RE.exec(parsed.pathname)
  if (!pathMatch) return null

  return {
    owner: pathMatch[1],
    repo: pathMatch[2],
    number: Number(pathMatch[3])
  }
}

/** Map GitHub issue state + labels/assignee into Kleron's `TicketStatusCategory`. */
export function mapGitHubStatusCategory(
  state: string | undefined,
  labels: readonly string[],
  hasAssignee: boolean
): TicketStatusCategory {
  const normalized = state?.trim().toLowerCase()
  if (normalized === 'closed') return 'done'
  if (normalized === 'open') {
    if (hasAssignee || labels.some((label) => IN_PROGRESS_LABEL_RE.test(label))) {
      return 'in-progress'
    }
    return 'todo'
  }
  return 'unknown'
}

/**
 * Extract markdown task-list items (`- [ ] ...` / `- [x] ...`) from a GitHub
 * issue body as `NormalizedSubtask[]`. Ignores fenced code blocks and keys
 * linked issues cleanly (e.g. `#43`, `other/repo#7`, or `#42-1`).
 */
export function extractGitHubSubtasks(
  body: string,
  owner: string,
  repo: string,
  issueNumber: number
): NormalizedSubtask[] {
  if (!body) return []

  const lines = body.replace(/\r\n/g, '\n').split('\n')
  const subtasks: NormalizedSubtask[] = []
  const seenKeys = new Set<string>()
  let inFence = false
  let fenceMarker = ''
  let itemIndex = 0

  for (const line of lines) {
    const fenceMatch = FENCE_RE.exec(line)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      if (!inFence) {
        inFence = true
        fenceMarker = marker
      } else if (marker === fenceMarker) {
        inFence = false
        fenceMarker = ''
      }
      continue
    }
    if (inFence) continue

    const itemMatch = CHECKLIST_ITEM_RE.exec(line)
    if (!itemMatch) continue

    itemIndex += 1
    const checked = itemMatch[1].toLowerCase() === 'x'
    const title = itemMatch[2].trim()
    const statusCategory: TicketStatusCategory = checked ? 'done' : 'todo'

    let key = `#${issueNumber}-${itemIndex}`
    let url: string | undefined

    const urlMatch = INLINE_ISSUE_URL_RE.exec(title)
    if (urlMatch) {
      const refOwner = urlMatch[1]
      const refRepo = urlMatch[2]
      const refNum = Number(urlMatch[3])
      const sameRepo =
        refOwner.toLowerCase() === owner.toLowerCase() &&
        refRepo.toLowerCase() === repo.toLowerCase()
      const candidateKey = sameRepo ? `#${refNum}` : buildIssueKey(refOwner, refRepo, refNum)
      if (!seenKeys.has(candidateKey)) {
        key = candidateKey
        url = buildIssueUrl(refOwner, refRepo, refNum)
      }
    } else {
      const crossMatch = INLINE_CROSS_REPO_RE.exec(title)
      if (crossMatch) {
        const refOwner = crossMatch[1]
        const refRepo = crossMatch[2]
        const refNum = Number(crossMatch[3])
        const candidateKey = buildIssueKey(refOwner, refRepo, refNum)
        if (!seenKeys.has(candidateKey)) {
          key = candidateKey
          url = buildIssueUrl(refOwner, refRepo, refNum)
        }
      } else {
        const sameMatch = INLINE_SAME_REPO_RE.exec(title)
        if (sameMatch) {
          const refNum = Number(sameMatch[1])
          const candidateKey = `#${refNum}`
          if (!seenKeys.has(candidateKey)) {
            key = candidateKey
            url = buildIssueUrl(owner, repo, refNum)
          }
        }
      }
    }

    seenKeys.add(key)
    subtasks.push({
      key,
      title,
      statusCategory,
      ...(url ? { url } : {})
    })
  }

  return subtasks
}

function extractLabels(raw: Array<GhLabelRaw | string> | undefined): string[] {
  if (!Array.isArray(raw)) return []
  const labels: string[] = []
  for (const item of raw) {
    const name = typeof item === 'string' ? item.trim() : item?.name?.trim()
    if (name) labels.push(name)
  }
  return labels
}

function extractAssignee(
  assignees: GhUserRaw[] | undefined,
  single?: GhUserRaw | null
): string | undefined {
  const first = assignees?.[0] ?? single ?? undefined
  return first?.login?.trim() || first?.name?.trim() || undefined
}

function formatStatusName(state: string | undefined): string {
  const lower = state?.trim().toLowerCase()
  if (lower === 'open') return 'Open'
  if (lower === 'closed') return 'Closed'
  return state?.trim() || 'Unknown'
}

function isGhUnavailableOrUnauth(err: unknown): boolean {
  const parts: string[] = []
  if (err instanceof Error) {
    parts.push(err.message)
    const cause = (err as { cause?: unknown }).cause as
      (NodeJS.ErrnoException & { stderr?: string }) | undefined
    if (cause?.code === 'ENOENT') return true
    if (typeof cause?.stderr === 'string') parts.push(cause.stderr)
    if (typeof cause?.message === 'string') parts.push(cause.message)
  } else {
    parts.push(String(err))
  }

  const combined = parts.join('\n').toLowerCase()
  return (
    combined.includes('not installed') ||
    combined.includes('enoent') ||
    combined.includes('not logged into') ||
    combined.includes('not signed in') ||
    combined.includes('gh auth login') ||
    combined.includes('no oauth token') ||
    combined.includes('authentication') ||
    combined.includes('bad credentials') ||
    combined.includes('http 401') ||
    combined.includes('401 unauthorized')
  )
}

function classifyGhError(err: unknown, context: string): TrackerError {
  if (err instanceof TrackerError) return err
  const message = err instanceof Error ? err.message : String(err)
  const lower = message.toLowerCase()

  if (
    lower.includes('not found') ||
    lower.includes('could not resolve to an issue') ||
    lower.includes('404')
  ) {
    return new TrackerError(
      'github',
      'not-found',
      `GitHub issue not found (${context}). Check the repository, issue number, or permissions.`,
      { status: 404, cause: err }
    )
  }
  if (lower.includes('rate limit') || lower.includes('429')) {
    return new TrackerError(
      'github',
      'rate-limit',
      `GitHub rate limit reached (${context}). Wait a moment and try again.`,
      { status: 429, retryable: true, cause: err }
    )
  }
  if (
    lower.includes('did not answer in time') ||
    lower.includes('econnrefused') ||
    lower.includes('enotfound') ||
    lower.includes('network')
  ) {
    return trackerNetworkError('github', err)
  }
  return new TrackerError('github', 'api', `GitHub CLI error (${context}): ${message}`, {
    cause: err
  })
}

function parseGhAuthAccount(output: string): string | undefined {
  const match = /Logged in to [^\s]+ (?:account|as) ([^\s(]+)/i.exec(output)
  return match?.[1]?.trim() || undefined
}

function extractOwnerRepoFromGhSearchItem(
  item: GhIssueRaw
): { owner: string; repo: string } | null {
  const nameWithOwner = item.repository?.nameWithOwner?.trim()
  if (nameWithOwner && nameWithOwner.includes('/')) {
    const [owner, repo] = nameWithOwner.split('/')
    if (owner && repo) return { owner, repo }
  }
  if (item.repository?.owner?.login && item.repository?.name) {
    return { owner: item.repository.owner.login, repo: item.repository.name }
  }
  if (item.url) {
    const parsed = parseGitHubIssueInput(item.url)
    if (parsed) return { owner: parsed.owner, repo: parsed.repo }
  }
  return null
}

function extractOwnerRepoFromRestItem(
  item: GitHubRestIssueRaw
): { owner: string; repo: string } | null {
  if (item.repository_url) {
    const match = REPO_API_URL_RE.exec(item.repository_url)
    if (match) return { owner: match[1], repo: match[2] }
  }
  if (item.html_url) {
    const parsed = parseGitHubIssueInput(item.html_url)
    if (parsed) return { owner: parsed.owner, repo: parsed.repo }
  }
  return null
}

export class GitHubAdapter implements TrackerAdapter {
  readonly provider = 'github' as const

  private readonly getToken: () => string | Promise<string>
  private readonly getCwd?: () => string | undefined
  private readonly runGhImpl: RunGhFn
  private readonly fetchImpl: GitHubFetchFn
  private readonly now: () => Date

  constructor(options: GitHubAdapterOptions) {
    this.getToken = options.getToken
    this.getCwd = options.getCwd
    this.runGhImpl = options.runGhImpl ?? runGh
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
    this.now = options.now ?? (() => new Date())
  }

  parseLink(url: string): TrackerRef | null {
    const parsed = parseGitHubIssueInput(url)
    if (!parsed) return null
    return {
      key: buildIssueKey(parsed.owner, parsed.repo, parsed.number),
      url: buildIssueUrl(parsed.owner, parsed.repo, parsed.number)
    }
  }

  async fetch(ref: TrackerRef): Promise<NormalizedTicket> {
    const parsed = parseGitHubIssueInput(ref.key) ?? parseGitHubIssueInput(ref.url)
    if (!parsed) {
      throw new TrackerError(
        'github',
        'invalid-ref',
        `Invalid GitHub issue reference: "${ref.key}".`
      )
    }

    const repoSlug = `${parsed.owner}/${parsed.repo}`
    const context = `issue ${buildIssueKey(parsed.owner, parsed.repo, parsed.number)}`

    try {
      const stdout = await this.runGhImpl(
        [
          'issue',
          'view',
          String(parsed.number),
          '--repo',
          repoSlug,
          '--json',
          GH_ISSUE_VIEW_FIELDS
        ],
        this.getCwd?.()
      )
      const issue = this.parseJson<GhIssueRaw>(stdout, context)
      return this.normalizeGhIssue(issue, parsed.owner, parsed.repo, parsed.number)
    } catch (err) {
      if (!isGhUnavailableOrUnauth(err)) {
        throw classifyGhError(err, context)
      }
      const token = await this.readToken()
      if (!token) {
        throw trackerNotConfiguredError(
          'github',
          'sign in with `gh auth login` or add a Personal Access Token'
        )
      }
      const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/issues/${parsed.number}`
      const issue = await this.githubRestGet<GitHubRestIssueRaw>(url, token, context)
      return this.normalizeRestIssue(issue, parsed.owner, parsed.repo, parsed.number)
    }
  }

  async search(query: string): Promise<NormalizedTicket[]> {
    const trimmed = query.trim()
    const context = 'issue search'

    try {
      const args = [
        'search',
        'issues',
        '--assignee',
        '@me',
        '--state',
        'open',
        '--limit',
        String(DEFAULT_SEARCH_LIMIT),
        '--json',
        GH_ISSUE_SEARCH_FIELDS
      ]
      if (trimmed) {
        args.push('--', trimmed)
      }
      const stdout = await this.runGhImpl(args, this.getCwd?.())
      const items = this.parseJson<GhIssueRaw[]>(stdout, context)
      if (!Array.isArray(items)) return []

      const normalized: NormalizedTicket[] = []
      for (const item of items) {
        if (typeof item.number !== 'number') continue
        const repoInfo = extractOwnerRepoFromGhSearchItem(item)
        if (!repoInfo) continue
        normalized.push(this.normalizeGhIssue(item, repoInfo.owner, repoInfo.repo, item.number))
      }
      return normalized
    } catch (err) {
      if (!isGhUnavailableOrUnauth(err)) {
        throw classifyGhError(err, context)
      }
      const token = await this.readToken()
      if (!token) {
        throw trackerNotConfiguredError(
          'github',
          'sign in with `gh auth login` or add a Personal Access Token'
        )
      }
      const q = trimmed
        ? `is:issue is:open assignee:@me ${trimmed}`
        : 'is:issue is:open assignee:@me'
      const params = new URLSearchParams({
        q,
        per_page: String(DEFAULT_SEARCH_LIMIT),
        sort: 'updated',
        order: 'desc'
      })
      const data = await this.githubRestGet<GitHubRestSearchResponseRaw>(
        `${GITHUB_API_BASE}/search/issues?${params.toString()}`,
        token,
        context
      )
      const items = Array.isArray(data.items) ? data.items : []
      const normalized: NormalizedTicket[] = []
      for (const item of items) {
        if (item.pull_request || typeof item.number !== 'number') continue
        const repoInfo = extractOwnerRepoFromRestItem(item)
        if (!repoInfo) continue
        normalized.push(this.normalizeRestIssue(item, repoInfo.owner, repoInfo.repo, item.number))
      }
      return normalized
    }
  }

  async testConnection(): Promise<TrackerConnectionTestResult> {
    try {
      const output = await this.runGhImpl(['auth', 'status'], this.getCwd?.())
      const account = parseGhAuthAccount(output)
      return {
        ok: true,
        provider: 'github',
        authMode: 'gh-cli',
        ...(account ? { account } : {}),
        message: account
          ? `Connected to GitHub via gh CLI as ${account}.`
          : 'Connected to GitHub via gh CLI.'
      }
    } catch (ghErr) {
      const token = await this.readToken()
      if (!token) {
        const err = isGhUnavailableOrUnauth(ghErr)
          ? trackerNotConfiguredError(
              'github',
              'sign in with `gh auth login` or add a Personal Access Token'
            )
          : classifyGhError(ghErr, 'auth status')
        return trackerErrorToConnectionResult('github', err, 'gh-cli')
      }

      try {
        const user = await this.githubRestGet<GhUserRaw>(
          `${GITHUB_API_BASE}/user`,
          token,
          'account check'
        )
        const account = user.login?.trim() || user.name?.trim() || undefined
        return {
          ok: true,
          provider: 'github',
          authMode: 'pat',
          ...(account ? { account } : {}),
          message: account
            ? `Connected to GitHub via PAT as ${account}.`
            : 'Connected to GitHub via PAT.'
        }
      } catch (patErr) {
        return trackerErrorToConnectionResult('github', patErr, 'pat')
      }
    }
  }

  private async readToken(): Promise<string> {
    return ((await this.getToken()) ?? '').trim()
  }

  private parseJson<T>(raw: string, context: string): T {
    try {
      return JSON.parse(raw) as T
    } catch (err) {
      throw new TrackerError('github', 'api', `GitHub returned invalid JSON (${context}).`, {
        cause: err
      })
    }
  }

  private async githubRestGet<T>(url: string, token: string, context: string): Promise<T> {
    let response: Response
    try {
      response = await this.fetchImpl(url, {
        method: 'GET',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'Kleron'
        }
      })
    } catch (err) {
      throw trackerNetworkError('github', err)
    }

    if (!response.ok) {
      throw trackerHttpError('github', response.status, context)
    }

    try {
      return (await response.json()) as T
    } catch (err) {
      throw new TrackerError('github', 'api', `GitHub returned invalid JSON (${context}).`, {
        cause: err
      })
    }
  }

  private normalizeGhIssue(
    issue: GhIssueRaw,
    owner: string,
    repo: string,
    fallbackNumber: number
  ): NormalizedTicket {
    const number = typeof issue.number === 'number' ? issue.number : fallbackNumber
    const key = buildIssueKey(owner, repo, number)
    const body = typeof issue.body === 'string' ? issue.body : ''
    const labels = extractLabels(issue.labels)
    const assignee = extractAssignee(issue.assignees)
    const statusCategory = mapGitHubStatusCategory(issue.state, labels, Boolean(assignee))

    return {
      provider: 'github',
      key,
      url: issue.url?.trim() || buildIssueUrl(owner, repo, number),
      title: issue.title?.trim() || key,
      description: body,
      statusName: formatStatusName(issue.state),
      statusCategory,
      labels,
      ...(assignee ? { assignee } : {}),
      subtasks: extractGitHubSubtasks(body, owner, repo, number),
      updatedAt: typeof issue.updatedAt === 'string' ? issue.updatedAt : '',
      fetchedAt: this.now().toISOString()
    }
  }

  private normalizeRestIssue(
    issue: GitHubRestIssueRaw,
    owner: string,
    repo: string,
    fallbackNumber: number
  ): NormalizedTicket {
    const number = typeof issue.number === 'number' ? issue.number : fallbackNumber
    const key = buildIssueKey(owner, repo, number)
    const body = typeof issue.body === 'string' ? issue.body : ''
    const labels = extractLabels(issue.labels)
    const assignee = extractAssignee(issue.assignees, issue.assignee)
    const statusCategory = mapGitHubStatusCategory(issue.state, labels, Boolean(assignee))

    return {
      provider: 'github',
      key,
      url: issue.html_url?.trim() || buildIssueUrl(owner, repo, number),
      title: issue.title?.trim() || key,
      description: body,
      statusName: formatStatusName(issue.state),
      statusCategory,
      labels,
      ...(assignee ? { assignee } : {}),
      subtasks: extractGitHubSubtasks(body, owner, repo, number),
      updatedAt: typeof issue.updated_at === 'string' ? issue.updated_at : '',
      fetchedAt: this.now().toISOString()
    }
  }
}
