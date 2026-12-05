// =============================================================================
// Jira Tracker Adapter — Pull-only (Cloud REST v3 + Server/DC PAT REST v2)
// =============================================================================
// Implements TrackerAdapter (spec-kanban-v2 §5.2, §12 Q1, V15).
// Strictly GET-only: never mutates remote Jira issues.
// Electron-free with injectable fetch & config getters for unit testing.
// =============================================================================

import type {
  JiraAuthMode,
  NormalizedSubtask,
  NormalizedTicket,
  TicketStatusCategory,
  TrackerConnectionTestResult,
  TrackerRef
} from '../../../shared/trackers'
import {
  adfToMarkdown,
  collectAdfMediaNodes,
  type AdfMediaNodeInfo,
  type AdfMediaResolved
} from './adfToMarkdown'
import {
  TrackerError,
  trackerErrorToConnectionResult,
  trackerHttpError,
  trackerNetworkError,
  trackerNotConfiguredError,
  type TrackerAdapter
} from './types'

export interface JiraAdapterConfig {
  baseUrl: string
  authMode: JiraAuthMode
  email?: string
  token: string
}

export type JiraFetchFn = (input: string | URL, init?: RequestInit) => Promise<Response>

export interface JiraAdapterOptions {
  /** Reads current Jira configuration and secret token. */
  getConfig: () => JiraAdapterConfig | Promise<JiraAdapterConfig>
  /** Optional synchronous baseUrl reader used by `parseLink` when `getConfig` is async. */
  getBaseUrl?: () => string
  /** Injectable fetch implementation (defaults to `globalThis.fetch`). */
  fetchImpl?: JiraFetchFn
  /** Injectable clock for deterministic `fetchedAt` timestamps in tests. */
  now?: () => Date
}

const JIRA_KEY_PATTERN = /^[A-Z][A-Z0-9_]*-\d+$/
const BROWSE_PATH_PATTERN = /^(.*?)\/browse\/([A-Za-z][A-Za-z0-9_]*-\d+)(?:\/|$)/
const ISSUES_PATH_PATTERN = /^(.*?)\/issues\/([A-Za-z][A-Za-z0-9_]*-\d+)(?:\/|$)/

const SEARCH_ISSUE_FIELDS = 'summary,description,status,labels,assignee,subtasks,updated'
const FETCH_ISSUE_FIELDS = `${SEARCH_ISSUE_FIELDS},attachment`
const DEFAULT_SEARCH_LIMIT = 25
const MAX_INLINE_IMAGE_BYTES = 2 * 1024 * 1024
const MAX_INLINE_IMAGES = 10

const INLINE_IMAGE_MIMES: Record<string, string> = {
  'image/png': 'image/png',
  'image/jpeg': 'image/jpeg',
  'image/jpg': 'image/jpeg',
  'image/gif': 'image/gif',
  'image/webp': 'image/webp'
}

interface JiraStatusCategoryRaw {
  key?: string
}

interface JiraStatusRaw {
  name?: string
  statusCategory?: JiraStatusCategoryRaw
}

interface JiraUserRaw {
  displayName?: string
  emailAddress?: string
  name?: string
}

interface JiraSubtaskRaw {
  key?: string
  fields?: {
    summary?: string
    status?: JiraStatusRaw
  }
}

interface JiraAttachmentRaw {
  id?: string
  filename?: string
  mimeType?: string
  size?: number
  content?: string
}

interface JiraIssueRaw {
  key?: string
  fields?: {
    summary?: string
    description?: unknown
    status?: JiraStatusRaw
    labels?: unknown
    assignee?: JiraUserRaw | null
    subtasks?: JiraSubtaskRaw[]
    attachment?: JiraAttachmentRaw[]
    updated?: string
  }
}

interface JiraSearchResponseRaw {
  issues?: JiraIssueRaw[]
}

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '')
}

function isHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

/** Escape a user search string for inclusion in a JQL double-quoted literal. */
export function escapeJqlString(value: string): string {
  return value
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .trim()
}

/** Map Jira `statusCategory.key` to Kleron's normalized `TicketStatusCategory`. */
export function mapJiraStatusCategory(categoryKey: string | undefined): TicketStatusCategory {
  switch (categoryKey?.toLowerCase()) {
    case 'new':
      return 'todo'
    case 'indeterminate':
      return 'in-progress'
    case 'done':
      return 'done'
    default:
      return 'unknown'
  }
}

/** Build JQL for empty ("Assigned to me") vs non-empty (exact key or summary search) queries. */
export function buildJiraSearchJql(query: string): string {
  const trimmed = query.trim()
  if (!trimmed) {
    return 'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC'
  }
  const upper = trimmed.toUpperCase()
  if (JIRA_KEY_PATTERN.test(upper)) {
    return `key = "${upper}" ORDER BY updated DESC`
  }
  return `summary ~ "${escapeJqlString(trimmed)}" ORDER BY updated DESC`
}

function buildBrowseUrl(baseUrl: string, key: string): string {
  return `${normalizeBaseUrl(baseUrl)}/browse/${encodeURIComponent(key)}`
}

function isKnownJiraHost(hostname: string): boolean {
  const lower = hostname.toLowerCase()
  return lower.endsWith('.atlassian.net') || lower.endsWith('.jira.com')
}

export class JiraAdapter implements TrackerAdapter {
  readonly provider = 'jira' as const

  private readonly getConfig: () => JiraAdapterConfig | Promise<JiraAdapterConfig>
  private readonly getBaseUrl?: () => string
  private readonly fetchImpl: JiraFetchFn
  private readonly now: () => Date
  /**
   * Maps a Jira Cloud site `baseUrl` to its `https://api.atlassian.com/ex/jira/{cloudId}/rest/api/3`
   * gateway when the configured API token is a fine-grained scoped token (which returns 401 on
   * `<site>.atlassian.net/rest/api/3` and requires the `api.atlassian.com/ex/jira/{cloudId}` route).
   */
  private readonly scopedApiBaseBySite = new Map<string, string>()

  constructor(options: JiraAdapterOptions) {
    this.getConfig = options.getConfig
    this.getBaseUrl = options.getBaseUrl
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
    this.now = options.now ?? (() => new Date())
  }

  private readConfiguredBaseUrlSync(): string {
    if (this.getBaseUrl) {
      return normalizeBaseUrl(this.getBaseUrl())
    }
    try {
      const maybe = this.getConfig()
      if (maybe && typeof (maybe as Promise<JiraAdapterConfig>).then !== 'function') {
        return normalizeBaseUrl((maybe as JiraAdapterConfig).baseUrl ?? '')
      }
    } catch {
      // Fall back to host/path heuristics when config getter cannot be read synchronously.
    }
    return ''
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

    const configuredBase = this.readConfiguredBaseUrlSync()
    let matchesConfiguredOrigin = false
    if (configuredBase && isHttpUrl(configuredBase)) {
      const baseParsed = new URL(configuredBase)
      matchesConfiguredOrigin = parsed.origin.toLowerCase() === baseParsed.origin.toLowerCase()
    }

    // 1. `?selectedIssue=PROJ-123` (Jira Cloud board/backlog/timeline deep link)
    const selectedIssue = parsed.searchParams.get('selectedIssue')?.trim().toUpperCase()
    if (selectedIssue && JIRA_KEY_PATTERN.test(selectedIssue)) {
      if (
        matchesConfiguredOrigin ||
        isKnownJiraHost(parsed.hostname) ||
        parsed.pathname.includes('/jira/')
      ) {
        const siteBase = matchesConfiguredOrigin ? configuredBase : parsed.origin
        return { key: selectedIssue, url: buildBrowseUrl(siteBase, selectedIssue) }
      }
    }

    // 2. `/browse/PROJ-123` (standard Cloud & Server/DC issue URL, including context paths like `/jira/browse/PROJ-123`)
    const browseMatch = BROWSE_PATH_PATTERN.exec(parsed.pathname)
    if (browseMatch) {
      const prefix = browseMatch[1].replace(/\/+$/, '')
      const key = browseMatch[2].toUpperCase()
      const siteBase = matchesConfiguredOrigin ? configuredBase : `${parsed.origin}${prefix}`
      return { key, url: buildBrowseUrl(siteBase, key) }
    }

    // 3. `/issues/PROJ-123` (Jira Cloud project issues view or Server/DC issue navigator)
    const issuesMatch = ISSUES_PATH_PATTERN.exec(parsed.pathname)
    if (issuesMatch) {
      const key = issuesMatch[2].toUpperCase()
      if (
        matchesConfiguredOrigin ||
        isKnownJiraHost(parsed.hostname) ||
        parsed.pathname.includes('/jira/')
      ) {
        const siteBase = matchesConfiguredOrigin ? configuredBase : parsed.origin
        return { key, url: buildBrowseUrl(siteBase, key) }
      }
    }

    return null
  }

  async fetch(ref: TrackerRef): Promise<NormalizedTicket> {
    const key = ref.key.trim().toUpperCase()
    if (!JIRA_KEY_PATTERN.test(key)) {
      throw new TrackerError('jira', 'invalid-ref', `Invalid Jira issue key: "${ref.key}".`)
    }

    const ctx = await this.resolveRequestContext()
    const issue = await this.jiraGet<JiraIssueRaw>(
      `issue/${encodeURIComponent(key)}?fields=${FETCH_ISSUE_FIELDS}`,
      ctx,
      `issue ${key}`
    )

    // Re-resolve active apiBase in case `jiraGet` just discovered the scoped Cloud gateway.
    const activeApiBase =
      ctx.authMode === 'cloud'
        ? (this.scopedApiBaseBySite.get(ctx.baseUrl) ?? ctx.apiBase)
        : ctx.apiBase
    const mediaMap = await this.resolveIssueMedia(
      issue.fields?.description,
      issue.fields?.attachment,
      { ...ctx, apiBase: activeApiBase }
    )

    return this.normalizeIssue(issue, ctx.baseUrl, ref.url, mediaMap)
  }

  async search(query: string): Promise<NormalizedTicket[]> {
    const ctx = await this.resolveRequestContext()
    const jql = buildJiraSearchJql(query)
    const params = new URLSearchParams({
      jql,
      maxResults: String(DEFAULT_SEARCH_LIMIT),
      fields: SEARCH_ISSUE_FIELDS
    })
    const searchEndpoint = ctx.authMode === 'cloud' ? 'search/jql' : 'search'
    const data = await this.jiraGet<JiraSearchResponseRaw>(
      `${searchEndpoint}?${params.toString()}`,
      ctx,
      'issue search'
    )

    const issues = Array.isArray(data.issues) ? data.issues : []
    return issues
      .filter((item): item is JiraIssueRaw => Boolean(item && typeof item.key === 'string'))
      .map((item) => this.normalizeIssue(item, ctx.baseUrl))
  }

  async testConnection(): Promise<TrackerConnectionTestResult> {
    let authMode: JiraAuthMode = 'cloud'
    try {
      const raw = await this.getConfig()
      authMode = raw.authMode === 'pat' ? 'pat' : 'cloud'
      const ctx = this.validateConfig(raw)
      const me = await this.jiraGet<JiraUserRaw>('myself', ctx, 'account check')
      const account = me.displayName || me.emailAddress || me.name || undefined
      const resolvedMode =
        ctx.authMode === 'cloud' && this.scopedApiBaseBySite.has(ctx.baseUrl)
          ? 'cloud-scoped'
          : ctx.authMode
      return {
        ok: true,
        provider: 'jira',
        authMode: resolvedMode,
        ...(account ? { account } : {}),
        message: account ? `Connected to Jira as ${account}.` : 'Connected to Jira.'
      }
    } catch (err) {
      return trackerErrorToConnectionResult('jira', err, authMode)
    }
  }

  private async resolveRequestContext(): Promise<{
    baseUrl: string
    apiBase: string
    authMode: JiraAuthMode
    usingScopedGateway: boolean
    headers: Record<string, string>
  }> {
    const config = await this.getConfig()
    return this.validateConfig(config)
  }

  private validateConfig(config: JiraAdapterConfig): {
    baseUrl: string
    apiBase: string
    authMode: JiraAuthMode
    usingScopedGateway: boolean
    headers: Record<string, string>
  } {
    const baseUrl = normalizeBaseUrl(config.baseUrl ?? '')
    const authMode: JiraAuthMode = config.authMode === 'pat' ? 'pat' : 'cloud'
    const token = (config.token ?? '').trim()
    const email = (config.email ?? '').trim()

    if (!baseUrl || !isHttpUrl(baseUrl)) {
      throw trackerNotConfiguredError('jira', 'a valid Jira base URL is required')
    }
    if (!token) {
      throw trackerNotConfiguredError(
        'jira',
        authMode === 'cloud' ? 'an API token is required' : 'a Personal Access Token is required'
      )
    }
    if (authMode === 'cloud' && !email) {
      throw trackerNotConfiguredError('jira', 'an account email is required for Jira Cloud')
    }

    const authorization =
      authMode === 'cloud'
        ? `Basic ${Buffer.from(`${email}:${token}`, 'utf8').toString('base64')}`
        : `Bearer ${token}`

    const apiVersion = authMode === 'cloud' ? '3' : '2'
    const cachedScopedBase =
      authMode === 'cloud' ? this.scopedApiBaseBySite.get(baseUrl) : undefined
    return {
      baseUrl,
      apiBase: cachedScopedBase ?? `${baseUrl}/rest/api/${apiVersion}`,
      authMode,
      usingScopedGateway: Boolean(cachedScopedBase),
      headers: {
        Accept: 'application/json',
        Authorization: authorization
      }
    }
  }

  private async resolveCloudScopedApiBase(baseUrl: string): Promise<string | null> {
    try {
      const res = await this.fetchImpl(`${baseUrl}/_edge/tenant_info`, {
        method: 'GET',
        headers: { Accept: 'application/json' }
      })
      if (!res.ok) return null
      const data = (await res.json()) as { cloudId?: unknown }
      const cloudId = typeof data?.cloudId === 'string' ? data.cloudId.trim() : ''
      if (!cloudId) return null
      return `https://api.atlassian.com/ex/jira/${encodeURIComponent(cloudId)}/rest/api/3`
    } catch {
      // tenant_info is best-effort discovery for scoped Jira Cloud tokens.
      return null
    }
  }

  private async performGet(url: string, headers: Record<string, string>): Promise<Response> {
    try {
      return await this.fetchImpl(url, {
        method: 'GET',
        headers
      })
    } catch (err) {
      throw trackerNetworkError('jira', err)
    }
  }

  private async jiraGet<T>(
    pathAndQuery: string,
    ctx: {
      baseUrl: string
      apiBase: string
      authMode: JiraAuthMode
      usingScopedGateway: boolean
      headers: Record<string, string>
    },
    context: string
  ): Promise<T> {
    let response = await this.performGet(`${ctx.apiBase}/${pathAndQuery}`, ctx.headers)

    // Scoped Jira Cloud API tokens are rejected on `<site>.atlassian.net/rest/api/3` (returning
    // 401 on `/myself` & `/search/jql`, and 404 on `/issue/{key}` due to Jira's anti-enumeration
    // policy) and must call `https://api.atlassian.com/ex/jira/{cloudId}/rest/api/3` instead.
    // Conversely, if a user switches from a scoped token back to a classic token, fall back to
    // the site URL on 401.
    if (ctx.authMode === 'cloud') {
      if (!ctx.usingScopedGateway && (response.status === 401 || response.status === 404)) {
        const scopedBase = await this.resolveCloudScopedApiBase(ctx.baseUrl)
        if (scopedBase) {
          const retry = await this.performGet(`${scopedBase}/${pathAndQuery}`, ctx.headers)
          if (retry.ok) {
            this.scopedApiBaseBySite.set(ctx.baseUrl, scopedBase)
            response = retry
          } else if (retry.status === 403) {
            throw trackerHttpError(
              'jira',
              403,
              `${context} — scoped token may be missing read:jira-work or read:jira-user`
            )
          } else if (response.status === 401) {
            response = retry
          }
          // When initial status was 404 (e.g. classic token + genuinely missing issue) and the
          // scoped gateway retry did not succeed, keep the original 404 response.
        }
      } else if (ctx.usingScopedGateway && response.status === 401) {
        this.scopedApiBaseBySite.delete(ctx.baseUrl)
        const retry = await this.performGet(
          `${ctx.baseUrl}/rest/api/3/${pathAndQuery}`,
          ctx.headers
        )
        if (retry.ok) {
          response = retry
        }
      }
    }

    if (!response.ok) {
      throw trackerHttpError('jira', response.status, context)
    }

    try {
      return (await response.json()) as T
    } catch (err) {
      throw new TrackerError('jira', 'api', `Jira returned invalid JSON (${context}).`, {
        cause: err
      })
    }
  }

  private mediaKey(media: AdfMediaNodeInfo): string {
    return `${media.mediaType}:${media.id ?? ''}:${media.url ?? ''}:${media.alt ?? ''}`
  }

  private normalizeImageMime(raw: string | null | undefined): string | null {
    if (!raw) return null
    const base = raw.split(';')[0].trim().toLowerCase()
    return INLINE_IMAGE_MIMES[base] ?? null
  }

  private async downloadImageDataUri(
    url: string,
    headers: Record<string, string>,
    hintMime?: string
  ): Promise<string | null> {
    try {
      const res = await this.fetchImpl(url, { method: 'GET', headers })
      if (!res.ok) return null
      const mime = this.normalizeImageMime(res.headers.get('content-type') ?? hintMime)
      if (!mime) return null
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.byteLength === 0 || buf.byteLength > MAX_INLINE_IMAGE_BYTES) return null
      return `data:${mime};base64,${buf.toString('base64')}`
    } catch {
      // Best-effort inline image fetch — fall back to link or omit without failing the ticket.
      return null
    }
  }

  /**
   * Resolve ADF `media` nodes in a Jira description against `fields.attachment`
   * (or external URLs) and inline small images as `data:image/...;base64,...`.
   */
  private async resolveIssueMedia(
    description: unknown,
    rawAttachments: JiraAttachmentRaw[] | undefined,
    ctx: {
      baseUrl: string
      apiBase: string
      headers: Record<string, string>
    }
  ): Promise<Map<string, AdfMediaResolved>> {
    const resolved = new Map<string, AdfMediaResolved>()
    const mediaNodes = collectAdfMediaNodes(description)
    if (mediaNodes.length === 0) return resolved

    const attachments = Array.isArray(rawAttachments) ? rawAttachments : []
    const usedAttachmentIds = new Set<string>()
    let inlinedCount = 0

    const matchAttachment = (media: AdfMediaNodeInfo): JiraAttachmentRaw | undefined => {
      if (media.id) {
        const byId = attachments.find((a) => a.id && a.id === media.id)
        if (byId) return byId
      }
      if (media.alt) {
        const needle = media.alt.trim().toLowerCase()
        const byName = attachments.find(
          (a) =>
            a.filename &&
            a.filename.trim().toLowerCase() === needle &&
            (!a.id || !usedAttachmentIds.has(a.id))
        )
        if (byName) return byName
      }
      // Fallback: Jira ADF `media.attrs.id` is a Media Services UUID rather than the REST
      // numeric `attachment.id`, and pasted screenshots sometimes omit `alt`. Match the next
      // unclaimed image attachment in upload order.
      return attachments.find(
        (a) =>
          Boolean(this.normalizeImageMime(a.mimeType)) && (!a.id || !usedAttachmentIds.has(a.id))
      )
    }

    const authHeaders = {
      Authorization: ctx.headers.Authorization,
      Accept: '*/*'
    }

    for (const media of mediaNodes) {
      const key = this.mediaKey(media)
      if (resolved.has(key)) continue

      if (media.mediaType === 'external' && media.url && isHttpUrl(media.url)) {
        if (inlinedCount < MAX_INLINE_IMAGES) {
          // Never send Jira Authorization headers to third-party image hosts.
          const dataUri = await this.downloadImageDataUri(media.url, { Accept: 'image/*' })
          if (dataUri) {
            inlinedCount++
            resolved.set(key, { src: dataUri, alt: media.alt })
            continue
          }
        }
        resolved.set(key, { src: media.url, alt: media.alt, asLink: true })
        continue
      }

      if (media.mediaType === 'file') {
        const att = matchAttachment(media)
        if (!att) continue
        if (att.id) usedAttachmentIds.add(att.id)

        const mime = this.normalizeImageMime(att.mimeType)
        const label = media.alt || att.filename || 'attachment'
        const fallbackHref = att.content && isHttpUrl(att.content) ? att.content : undefined

        if (
          mime &&
          inlinedCount < MAX_INLINE_IMAGES &&
          (att.size === undefined || att.size <= MAX_INLINE_IMAGE_BYTES)
        ) {
          // Route through `ctx.apiBase` when we have an attachment id so scoped Cloud tokens
          // hit `api.atlassian.com/ex/jira/{cloudId}/rest/api/3/attachment/content/{id}`.
          const fetchUrl = att.id
            ? `${ctx.apiBase}/attachment/content/${encodeURIComponent(att.id)}`
            : fallbackHref
          if (fetchUrl) {
            const dataUri = await this.downloadImageDataUri(fetchUrl, authHeaders, mime)
            if (dataUri) {
              inlinedCount++
              resolved.set(key, { src: dataUri, alt: label })
              continue
            }
          }
        }

        if (fallbackHref) {
          resolved.set(key, { src: fallbackHref, alt: label, asLink: true })
        }
      }
    }

    return resolved
  }

  private normalizeIssue(
    issue: JiraIssueRaw,
    baseUrl: string,
    fallbackUrl?: string,
    mediaMap?: Map<string, AdfMediaResolved>
  ): NormalizedTicket {
    const key = (issue.key ?? '').trim().toUpperCase()
    const fields = issue.fields ?? {}
    const statusName = fields.status?.name?.trim() || 'Unknown'
    const statusCategory = mapJiraStatusCategory(fields.status?.statusCategory?.key)
    const labels = Array.isArray(fields.labels)
      ? fields.labels.filter((l): l is string => typeof l === 'string' && l.length > 0)
      : []
    const assignee =
      fields.assignee?.displayName?.trim() ||
      fields.assignee?.emailAddress?.trim() ||
      fields.assignee?.name?.trim() ||
      undefined

    const subtasks: NormalizedSubtask[] = Array.isArray(fields.subtasks)
      ? fields.subtasks
          .filter(
            (st): st is JiraSubtaskRaw & { key: string } =>
              typeof st?.key === 'string' && st.key.length > 0
          )
          .map((st) => {
            const stKey = st.key.trim().toUpperCase()
            return {
              key: stKey,
              title: st.fields?.summary?.trim() || stKey,
              statusCategory: mapJiraStatusCategory(st.fields?.status?.statusCategory?.key),
              url: buildBrowseUrl(baseUrl, stKey)
            }
          })
      : []

    return {
      provider: 'jira',
      key,
      url: key ? buildBrowseUrl(baseUrl, key) : (fallbackUrl ?? baseUrl),
      title: fields.summary?.trim() || key,
      description: adfToMarkdown(
        fields.description,
        mediaMap && mediaMap.size > 0
          ? { resolveMedia: (media) => mediaMap.get(this.mediaKey(media)) }
          : undefined
      ),
      statusName,
      statusCategory,
      labels,
      ...(assignee ? { assignee } : {}),
      subtasks,
      updatedAt: typeof fields.updated === 'string' ? fields.updated : '',
      fetchedAt: this.now().toISOString()
    }
  }
}
