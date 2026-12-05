// =============================================================================
// Linear Tracker Adapter — Pull-only GraphQL API
// =============================================================================
// Implements TrackerAdapter (spec-kanban-v2 §5.2, V15).
// Strictly read-only GraphQL queries (`POST https://api.linear.app/graphql`):
// never sends mutations or modifies remote Linear issues.
// Electron-free with injectable fetch & API key getter for unit testing.
// =============================================================================

import type {
  NormalizedSubtask,
  NormalizedTicket,
  TicketStatusCategory,
  TrackerConnectionTestResult,
  TrackerRef
} from '../../../shared/trackers'
import {
  TrackerError,
  trackerErrorToConnectionResult,
  trackerHttpError,
  trackerNetworkError,
  trackerNotConfiguredError,
  type TrackerAdapter
} from './types'

export type LinearFetchFn = (input: string | URL, init?: RequestInit) => Promise<Response>

export interface LinearAdapterOptions {
  /** Reads the configured Linear personal API key (`trackers.linear.apiKey`). */
  getApiKey: () => string | Promise<string>
  /** Injectable fetch implementation (defaults to `globalThis.fetch`). */
  fetchImpl?: LinearFetchFn
  /** Injectable clock for deterministic `fetchedAt` timestamps in tests. */
  now?: () => Date
}

const LINEAR_GRAPHQL_URL = 'https://api.linear.app/graphql'
const DEFAULT_SEARCH_LIMIT = 25

const LINEAR_KEY_RE = /^[A-Z][A-Z0-9]*-\d+$/
const LINEAR_ISSUE_PATH_RE = /^\/([^/]+)\/issue\/([A-Za-z][A-Za-z0-9]*-\d+)(?:\/|$)/

const ISSUE_SELECTION = `
  identifier
  title
  description
  url
  updatedAt
  state {
    name
    type
  }
  labels {
    nodes {
      name
    }
  }
  assignee {
    name
    displayName
  }
  children {
    nodes {
      identifier
      title
      url
      state {
        name
        type
      }
    }
  }
`

const ISSUE_BY_IDENTIFIER_QUERY = `
  query IssueByIdentifier($id: String!) {
    issue(id: $id) {
      ${ISSUE_SELECTION}
    }
  }
`

const VIEWER_ASSIGNED_ISSUES_QUERY = `
  query ViewerAssignedIssues($first: Int!) {
    viewer {
      assignedIssues(
        first: $first
        filter: { state: { type: { nin: ["completed", "canceled"] } } }
      ) {
        nodes {
          ${ISSUE_SELECTION}
        }
      }
    }
  }
`

const ISSUE_SEARCH_QUERY = `
  query SearchIssues($query: String!, $first: Int!) {
    issueSearch(query: $query, first: $first) {
      nodes {
        ${ISSUE_SELECTION}
      }
    }
  }
`

const VIEWER_CHECK_QUERY = `
  query ViewerCheck {
    viewer {
      id
      name
      displayName
      email
    }
  }
`

interface LinearStateRaw {
  name?: string
  type?: string
}

interface LinearLabelRaw {
  name?: string
}

interface LinearUserRaw {
  id?: string
  name?: string
  displayName?: string
  email?: string
}

interface LinearChildIssueRaw {
  identifier?: string
  title?: string
  url?: string
  state?: LinearStateRaw
}

interface LinearIssueRaw {
  identifier?: string
  title?: string
  description?: string | null
  url?: string
  updatedAt?: string
  state?: LinearStateRaw
  labels?: { nodes?: LinearLabelRaw[] }
  assignee?: LinearUserRaw | null
  children?: { nodes?: LinearChildIssueRaw[] }
}

interface LinearGraphQLErrorRaw {
  message?: string
  extensions?: {
    code?: string
  }
}

interface LinearGraphQLResponseRaw<T> {
  data?: T
  errors?: LinearGraphQLErrorRaw[]
}

/** Map Linear workflow state `type` to Kleron's normalized `TicketStatusCategory`. */
export function mapLinearStatusCategory(stateType: string | undefined): TicketStatusCategory {
  switch (stateType?.trim().toLowerCase()) {
    case 'triage':
    case 'backlog':
    case 'unstarted':
      return 'todo'
    case 'started':
      return 'in-progress'
    case 'completed':
    case 'canceled':
      return 'done'
    default:
      return 'unknown'
  }
}

function isLinearHost(hostname: string): boolean {
  const lower = hostname.toLowerCase()
  return lower === 'linear.app' || lower === 'www.linear.app'
}

function classifyGraphQLErrors(errors: LinearGraphQLErrorRaw[], context: string): TrackerError {
  const first = errors[0]
  const message = first?.message?.trim() || 'Unknown GraphQL error'
  const code = first?.extensions?.code?.toUpperCase() ?? ''
  const lower = message.toLowerCase()

  if (
    code === 'AUTHENTICATION_ERROR' ||
    code === 'UNAUTHENTICATED' ||
    lower.includes('authentication') ||
    lower.includes('unauthorized') ||
    lower.includes('invalid api key')
  ) {
    return new TrackerError(
      'linear',
      'auth',
      `Linear rejected the API key (${context}). Check your API key in Settings → Kanban.`,
      { status: 401 }
    )
  }

  if (code === 'RATELIMITED' || lower.includes('rate limit')) {
    return new TrackerError(
      'linear',
      'rate-limit',
      `Linear rate limit reached (${context}). Wait a moment and try again.`,
      { status: 429, retryable: true }
    )
  }

  if (lower.includes('entity not found') || lower.includes('not found')) {
    return new TrackerError(
      'linear',
      'not-found',
      `Linear issue not found (${context}). Check the issue key or permissions.`,
      { status: 404 }
    )
  }

  return new TrackerError('linear', 'api', `Linear GraphQL error (${context}): ${message}`)
}

export class LinearAdapter implements TrackerAdapter {
  readonly provider = 'linear' as const

  private readonly getApiKey: () => string | Promise<string>
  private readonly fetchImpl: LinearFetchFn
  private readonly now: () => Date

  constructor(options: LinearAdapterOptions) {
    this.getApiKey = options.getApiKey
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
    this.now = options.now ?? (() => new Date())
  }

  parseLink(rawUrl: string): TrackerRef | null {
    const trimmed = rawUrl.trim()
    if (!trimmed) return null

    let parsed: URL
    try {
      parsed = new URL(trimmed)
    } catch {
      return null
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    if (!isLinearHost(parsed.hostname)) return null

    const match = LINEAR_ISSUE_PATH_RE.exec(parsed.pathname)
    if (!match) return null

    const workspace = match[1]
    const key = match[2].toUpperCase()
    return {
      key,
      url: `https://linear.app/${workspace}/issue/${key}`
    }
  }

  async fetch(ref: TrackerRef): Promise<NormalizedTicket> {
    const key = ref.key.trim().toUpperCase()
    if (!LINEAR_KEY_RE.test(key)) {
      throw new TrackerError('linear', 'invalid-ref', `Invalid Linear issue key: "${ref.key}".`)
    }

    const data = await this.graphqlQuery<{ issue?: LinearIssueRaw | null }>(
      ISSUE_BY_IDENTIFIER_QUERY,
      { id: key },
      `issue ${key}`
    )

    if (!data.issue) {
      throw new TrackerError(
        'linear',
        'not-found',
        `Linear issue not found (issue ${key}). Check the issue key or permissions.`,
        { status: 404 }
      )
    }

    return this.normalizeIssue(data.issue, ref.url)
  }

  async search(query: string): Promise<NormalizedTicket[]> {
    const trimmed = query.trim()

    if (!trimmed) {
      const data = await this.graphqlQuery<{
        viewer?: { assignedIssues?: { nodes?: LinearIssueRaw[] } }
      }>(VIEWER_ASSIGNED_ISSUES_QUERY, { first: DEFAULT_SEARCH_LIMIT }, 'assigned issues')
      const nodes = data.viewer?.assignedIssues?.nodes ?? []
      return nodes
        .filter((item): item is LinearIssueRaw =>
          Boolean(item && typeof item.identifier === 'string')
        )
        .map((item) => this.normalizeIssue(item))
    }

    const data = await this.graphqlQuery<{
      issueSearch?: { nodes?: LinearIssueRaw[] }
    }>(ISSUE_SEARCH_QUERY, { query: trimmed, first: DEFAULT_SEARCH_LIMIT }, 'issue search')
    const nodes = data.issueSearch?.nodes ?? []
    return nodes
      .filter((item): item is LinearIssueRaw =>
        Boolean(item && typeof item.identifier === 'string')
      )
      .map((item) => this.normalizeIssue(item))
  }

  async testConnection(): Promise<TrackerConnectionTestResult> {
    try {
      const data = await this.graphqlQuery<{ viewer?: LinearUserRaw | null }>(
        VIEWER_CHECK_QUERY,
        {},
        'account check'
      )
      const viewer = data.viewer
      const account =
        viewer?.displayName?.trim() || viewer?.name?.trim() || viewer?.email?.trim() || undefined
      return {
        ok: true,
        provider: 'linear',
        authMode: 'api-key',
        ...(account ? { account } : {}),
        message: account ? `Connected to Linear as ${account}.` : 'Connected to Linear.'
      }
    } catch (err) {
      return trackerErrorToConnectionResult('linear', err, 'api-key')
    }
  }

  private async resolveApiKey(): Promise<string> {
    const apiKey = ((await this.getApiKey()) ?? '').trim()
    if (!apiKey) {
      throw trackerNotConfiguredError('linear', 'an API key is required')
    }
    return apiKey
  }

  private async graphqlQuery<T>(
    query: string,
    variables: Record<string, unknown>,
    context: string
  ): Promise<T> {
    const apiKey = await this.resolveApiKey()

    let response: Response
    try {
      response = await this.fetchImpl(LINEAR_GRAPHQL_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: apiKey
        },
        body: JSON.stringify({ query, variables })
      })
    } catch (err) {
      throw trackerNetworkError('linear', err)
    }

    if (!response.ok) {
      throw trackerHttpError('linear', response.status, context)
    }

    let payload: LinearGraphQLResponseRaw<T>
    try {
      payload = (await response.json()) as LinearGraphQLResponseRaw<T>
    } catch (err) {
      throw new TrackerError('linear', 'api', `Linear returned invalid JSON (${context}).`, {
        cause: err
      })
    }

    if (Array.isArray(payload.errors) && payload.errors.length > 0) {
      throw classifyGraphQLErrors(payload.errors, context)
    }

    if (!payload.data) {
      throw new TrackerError('linear', 'api', `Linear returned an empty response (${context}).`)
    }

    return payload.data
  }

  private normalizeIssue(issue: LinearIssueRaw, fallbackUrl?: string): NormalizedTicket {
    const key = (issue.identifier ?? '').trim().toUpperCase()
    const statusName = issue.state?.name?.trim() || 'Unknown'
    const statusCategory = mapLinearStatusCategory(issue.state?.type)
    const labels = Array.isArray(issue.labels?.nodes)
      ? issue.labels.nodes
          .map((l) => l?.name?.trim())
          .filter((name): name is string => Boolean(name))
      : []
    const assignee =
      issue.assignee?.displayName?.trim() || issue.assignee?.name?.trim() || undefined

    const subtasks: NormalizedSubtask[] = Array.isArray(issue.children?.nodes)
      ? issue.children.nodes
          .filter(
            (child): child is LinearChildIssueRaw & { identifier: string } =>
              typeof child?.identifier === 'string' && child.identifier.trim().length > 0
          )
          .map((child) => {
            const childKey = child.identifier.trim().toUpperCase()
            const childUrl = child.url?.trim() || undefined
            return {
              key: childKey,
              title: child.title?.trim() || childKey,
              statusCategory: mapLinearStatusCategory(child.state?.type),
              ...(childUrl ? { url: childUrl } : {})
            }
          })
      : []

    return {
      provider: 'linear',
      key,
      url: issue.url?.trim() || fallbackUrl || '',
      title: issue.title?.trim() || key,
      description: typeof issue.description === 'string' ? issue.description : '',
      statusName,
      statusCategory,
      labels,
      ...(assignee ? { assignee } : {}),
      subtasks,
      updatedAt: typeof issue.updatedAt === 'string' ? issue.updatedAt : '',
      fetchedAt: this.now().toISOString()
    }
  }
}
