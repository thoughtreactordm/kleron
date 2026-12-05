// =============================================================================
// External tracker adapters — main-process contract & error helpers
// =============================================================================
// Pull-only adapter interface shared by Jira, GitHub Issues, Linear, and
// Link-only implementations (spec-kanban-v2 §5.2, V15). Intentionally free of
// Electron imports so every adapter is unit-testable in Node.
// =============================================================================

import type {
  NormalizedTicket,
  TrackerConnectionTestResult,
  TrackerProvider,
  TrackerRef
} from '../../../shared/trackers'

/** Pull-only external tracker adapter contract. Adapters must never mutate remote issues. */
export interface TrackerAdapter {
  readonly provider: TrackerProvider
  /** Recognize a tracker URL (or shorthand like `owner/repo#42`) and return `{ key, url }`, or null. */
  parseLink(url: string): TrackerRef | null
  /** Fetch and normalize a single Story/Issue. */
  fetch(ref: TrackerRef): Promise<NormalizedTicket>
  /** Optional "Assigned to me" (empty query) and quick-search picker. */
  search?(query: string): Promise<NormalizedTicket[]>
  /** Optional credential / CLI health check surfaced in Settings → Kanban. */
  testConnection?(): Promise<TrackerConnectionTestResult>
}

export type TrackerErrorCode =
  'not-configured' | 'auth' | 'not-found' | 'rate-limit' | 'network' | 'invalid-ref' | 'api'

export interface TrackerErrorOptions {
  status?: number
  retryable?: boolean
  cause?: unknown
}

const PROVIDER_LABELS: Record<TrackerProvider, string> = {
  jira: 'Jira',
  github: 'GitHub',
  linear: 'Linear',
  link: 'Link'
}

/** Human-readable provider label for error messages and UI status text. */
export function trackerProviderLabel(provider: TrackerProvider): string {
  return PROVIDER_LABELS[provider]
}

/**
 * Structured error thrown by tracker adapters. Messages must remain safe to
 * surface in UI toasts and diagnostics — never include tokens, API keys, or
 * raw Authorization headers.
 */
export class TrackerError extends Error {
  readonly provider: TrackerProvider
  readonly code: TrackerErrorCode
  readonly status?: number
  readonly retryable: boolean

  constructor(
    provider: TrackerProvider,
    code: TrackerErrorCode,
    message: string,
    options?: TrackerErrorOptions
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined)
    this.name = 'TrackerError'
    this.provider = provider
    this.code = code
    this.status = options?.status
    this.retryable = options?.retryable ?? (code === 'network' || code === 'rate-limit')
  }
}

export function isTrackerError(err: unknown): err is TrackerError {
  return err instanceof TrackerError
}

/** True when the failure is missing configuration or rejected credentials (401/403). */
export function isTrackerAuthError(err: unknown): boolean {
  return isTrackerError(err) && (err.code === 'auth' || err.code === 'not-configured')
}

/** Build an actionable not-configured error pointing the user to Settings → Kanban. */
export function trackerNotConfiguredError(provider: TrackerProvider, detail: string): TrackerError {
  const name = trackerProviderLabel(provider)
  return new TrackerError(
    provider,
    'not-configured',
    `${name} is not configured: ${detail}. Update it in Settings → Kanban.`
  )
}

/**
 * Classify an HTTP error status from a tracker API into a `TrackerError` with
 * an actionable, credential-safe message.
 */
export function trackerHttpError(
  provider: TrackerProvider,
  status: number,
  context?: string
): TrackerError {
  const name = trackerProviderLabel(provider)
  const suffix = context ? ` (${context})` : ''

  if (status === 401) {
    return new TrackerError(
      provider,
      'auth',
      `${name} rejected the credentials (401 Unauthorized)${suffix}. Check your token in Settings → Kanban.`,
      { status }
    )
  }
  if (status === 403) {
    return new TrackerError(
      provider,
      'auth',
      `${name} denied access (403 Forbidden)${suffix}. Verify your account permissions and token scopes.`,
      { status }
    )
  }
  if (status === 404) {
    return new TrackerError(
      provider,
      'not-found',
      `${name} resource not found (404)${suffix}. Check the issue key or permissions.`,
      { status }
    )
  }
  if (status === 429) {
    return new TrackerError(
      provider,
      'rate-limit',
      `${name} rate limit reached (429)${suffix}. Wait a moment and try again.`,
      { status, retryable: true }
    )
  }
  return new TrackerError(
    provider,
    'api',
    `${name} API request failed (HTTP ${status})${suffix}.`,
    { status, retryable: status >= 500 }
  )
}

/** Extract a safe, readable detail string from an error (including Node `fetch` `cause`). */
function formatNetworkErrorDetail(err: unknown): string {
  const base = err instanceof Error ? err.message : String(err)
  const cause = err instanceof Error ? (err as { cause?: unknown }).cause : undefined
  if (!cause) return base
  if (cause instanceof Error) {
    const code = (cause as { code?: unknown }).code
    const causeMsg = cause.message?.trim()
    if (causeMsg && causeMsg !== base) {
      return typeof code === 'string' && !causeMsg.includes(code)
        ? `${base} (${code}: ${causeMsg})`
        : `${base} (${causeMsg})`
    }
    if (typeof code === 'string') return `${base} (${code})`
  }
  return base
}

/** Wrap a fetch / transport failure as a retryable network `TrackerError`. */
export function trackerNetworkError(provider: TrackerProvider, err: unknown): TrackerError {
  if (isTrackerError(err)) return err
  const name = trackerProviderLabel(provider)
  const detail = formatNetworkErrorDetail(err)
  return new TrackerError(provider, 'network', `Could not reach ${name}: ${detail}`, {
    retryable: true,
    cause: err
  })
}

/** Convert any caught adapter error into a `TrackerConnectionTestResult`. */
export function trackerErrorToConnectionResult(
  provider: TrackerProvider,
  err: unknown,
  authMode?: string
): TrackerConnectionTestResult {
  const message = isTrackerError(err)
    ? err.message
    : err instanceof Error
      ? err.message
      : String(err)
  return {
    ok: false,
    provider,
    ...(authMode ? { authMode } : {}),
    message
  }
}
