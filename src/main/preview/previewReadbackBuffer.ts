// ---------------------------------------------------------------------------
// previewReadbackBuffer — the bounded, redacted console/network ring (WS18-3).
// ---------------------------------------------------------------------------
//
// The pure core of the preview-readback collector: one per live preview
// session. Kept electron-free (no manager / settings / CDP imports — it ingests
// already-received CDP params and a caller-supplied `now`) so the bounding and
// redaction — the parts the card's verify pins down — are unit tested. See
// previewReadbackBuffer.test.ts. The collector in previewReadback.ts owns the
// session lifecycle, domain enable, and CDP subscription and feeds this.

import { oneBasedLine } from './cdpNormalize'

// ── Bounds ───────────────────────────────────────────────────────────────────
/** Console ring capacity per session. */
export const MAX_CONSOLE_ENTRIES = 500
/** Network ring capacity per session. */
export const MAX_NETWORK_ENTRIES = 300
/** Per-entry console text budget. A stringified DOM node is megabytes on its own. */
const MAX_CONSOLE_TEXT_CHARS = 800
/** Per-header value budget after redaction. */
const MAX_HEADER_VALUE_CHARS = 200
/** URL budget (post query-param redaction). */
const MAX_URL_CHARS = 500
/** How many console entries a single read returns (errors/warnings first). */
const CONSOLE_RESULT_CAP = 200
/** How many network entries a single read returns (failures first). */
const NETWORK_RESULT_CAP = 100
/** An in-flight request older than this is a long poll, not page work (WS18-13 settle). */
export const IN_FLIGHT_STALE_MS = 10_000
/** CDP resource types that stay open by design and never count as in flight. */
const STREAMING_TYPES = new Set(['EventSource', 'WebSocket'])

export type PreviewConsoleLevel = 'debug' | 'info' | 'log' | 'warn' | 'error'

export interface PreviewConsoleEntry {
  level: PreviewConsoleLevel
  text: string
  source?: string
  /** 1-based. */
  line?: number
  /** ms epoch, stamped at receipt. */
  at: number
}

export interface PreviewNetworkEntry {
  requestId: string
  method: string
  url: string
  resourceType?: string
  status?: number
  mimeType?: string
  failed: boolean
  canceled?: boolean
  failureText?: string
  durationMs?: number
  /** Redacted request headers (Authorization-class stripped). */
  requestHeaders?: Record<string, string>
  at: number
}

export interface ConsoleReadResult {
  running: boolean
  errorCount: number
  warningCount: number
  totalCount: number
  droppedCount: number
  entries: PreviewConsoleEntry[]
}

export interface NetworkReadResult {
  running: boolean
  failedCount: number
  totalCount: number
  droppedCount: number
  entries: PreviewNetworkEntry[]
}

const LEVEL_RANK: Record<PreviewConsoleLevel, number> = {
  debug: 0,
  info: 1,
  log: 1,
  warn: 2,
  error: 3
}

/**
 * One session's console + network rings. All ingestion goes through the
 * `record*` methods (which take a caller-supplied `now` so tests are
 * deterministic); reads apply filtering + a result cap that always keeps the
 * errors/failures an agent actually reads.
 */
export class PreviewSessionBuffer {
  private console: PreviewConsoleEntry[] = []
  private consoleDropped = 0
  private network: PreviewNetworkEntry[] = []
  private networkById = new Map<string, PreviewNetworkEntry>()
  private networkDropped = 0
  /** Requests still loading (requestId → start), for settle / wait_for network idle. */
  private inFlight = new Map<string, number>()
  private lastNetworkAt = 0

  recordConsoleApi(params: CdpConsoleApiCalled, now: number): void {
    const text = (params.args ?? []).slice(0, 10).map(stringifyArg).join(' ')
    this.pushConsole({
      level: mapConsoleType(params.type),
      text: truncateText(text),
      source: params.stackTrace?.callFrames?.[0]?.url || undefined,
      line: oneBasedLine(params.stackTrace?.callFrames?.[0]?.lineNumber),
      at: now
    })
  }

  recordException(params: CdpExceptionThrown, now: number): void {
    const ex = params.exceptionDetails
    const cls = ex?.exception?.className
    const message = ex?.exception?.description ?? ex?.text ?? 'Uncaught exception'
    this.pushConsole({
      level: 'error',
      text: truncateText(cls && !message.startsWith(cls) ? `${cls}: ${message}` : message),
      source: ex?.url || ex?.stackTrace?.callFrames?.[0]?.url || undefined,
      line: oneBasedLine(ex?.lineNumber ?? ex?.stackTrace?.callFrames?.[0]?.lineNumber),
      at: now
    })
  }

  recordRequest(params: CdpRequestWillBeSent, now: number): void {
    // A redirect reuses the requestId: close the previous hop with the redirect
    // status instead of orphaning it as a row that never finishes.
    const previous = params.redirectResponse ? this.networkById.get(params.requestId) : undefined
    if (previous && params.redirectResponse) {
      previous.status = params.redirectResponse.status
      previous.mimeType = params.redirectResponse.mimeType
      previous.durationMs = Math.max(0, now - previous.at)
    }
    const entry: PreviewNetworkEntry = {
      requestId: params.requestId,
      method: params.request?.method ?? 'GET',
      url: redactUrl(params.request?.url ?? ''),
      resourceType: params.type,
      failed: false,
      requestHeaders: redactHeaders(params.request?.headers),
      at: now
    }
    this.network.push(entry)
    this.networkById.set(params.requestId, entry)
    // Streams never finish, so they would hold the page busy forever.
    if (!STREAMING_TYPES.has(params.type ?? '')) {
      this.inFlight.set(params.requestId, now)
      this.lastNetworkAt = now
    }
    if (this.network.length > MAX_NETWORK_ENTRIES) {
      const overflow = this.network.length - MAX_NETWORK_ENTRIES
      const evicted = this.network.splice(0, overflow)
      this.networkDropped += overflow
      for (const e of evicted) {
        // A redirect's earlier hop shares the id with the live one; keep the live mapping.
        if (this.networkById.get(e.requestId) === e) this.networkById.delete(e.requestId)
      }
    }
  }

  recordResponse(params: CdpResponseReceived): void {
    const entry = this.networkById.get(params.requestId)
    if (!entry) return
    entry.status = params.response?.status
    entry.mimeType = params.response?.mimeType
    if (params.type) entry.resourceType = params.type
  }

  recordLoadingFinished(params: CdpLoadingFinished, now: number): void {
    this.settleRequest(params.requestId, now)
    const entry = this.networkById.get(params.requestId)
    if (!entry) return
    entry.durationMs = Math.max(0, now - entry.at)
  }

  recordLoadingFailed(params: CdpLoadingFailed, now: number): void {
    this.settleRequest(params.requestId, now)
    const entry = this.networkById.get(params.requestId)
    if (!entry) return
    entry.failed = true
    entry.canceled = params.canceled ?? false
    entry.failureText = params.errorText
    entry.durationMs = Math.max(0, now - entry.at)
    if (params.type) entry.resourceType = params.type
  }

  readConsole(opts: { since?: number; level?: PreviewConsoleLevel } = {}): ConsoleReadResult {
    const minRank = opts.level ? LEVEL_RANK[opts.level] : 0
    const since = opts.since ?? 0
    const matched = this.console.filter((e) => e.at > since && LEVEL_RANK[e.level] >= minRank)
    // Cap the result but never let a chatty log push out the errors/warnings an
    // agent actually reads: keep every problem, backfill with the most recent.
    const problems = matched.filter((e) => e.level === 'error' || e.level === 'warn')
    const rest = matched.filter((e) => e.level !== 'error' && e.level !== 'warn')
    const budget = Math.max(0, CONSOLE_RESULT_CAP - problems.length)
    const entries = [...problems, ...rest.slice(-budget)].sort((a, b) => a.at - b.at)
    return {
      running: true,
      errorCount: matched.filter((e) => e.level === 'error').length,
      warningCount: matched.filter((e) => e.level === 'warn').length,
      totalCount: matched.length,
      droppedCount: this.consoleDropped,
      entries
    }
  }

  readNetwork(opts: { failedOnly?: boolean } = {}): NetworkReadResult {
    const failedOnly = opts.failedOnly ?? true
    const failedCount = this.network.filter(isFailure).length
    const pool = failedOnly ? this.network.filter(isFailure) : this.network
    const failures = pool.filter(isFailure)
    const ok = pool.filter((e) => !isFailure(e))
    const budget = Math.max(0, NETWORK_RESULT_CAP - failures.length)
    const entries = [...failures, ...ok.slice(-budget)].sort((a, b) => a.at - b.at)
    return {
      running: true,
      failedCount,
      totalCount: this.network.length,
      droppedCount: this.networkDropped,
      entries
    }
  }

  /**
   * Requests in flight and how long the network has been quiet. A request
   * older than `IN_FLIGHT_STALE_MS` is treated as a long poll and not counted,
   * so one hanging request can't keep the page busy forever.
   */
  networkActivity(now: number): { inFlight: number; quietForMs: number } {
    for (const [id, startedAt] of this.inFlight) {
      if (now - startedAt > IN_FLIGHT_STALE_MS) this.inFlight.delete(id)
    }
    return { inFlight: this.inFlight.size, quietForMs: Math.max(0, now - this.lastNetworkAt) }
  }

  private settleRequest(requestId: string, now: number): void {
    if (this.inFlight.delete(requestId)) this.lastNetworkAt = now
  }

  private pushConsole(entry: PreviewConsoleEntry): void {
    this.console.push(entry)
    if (this.console.length > MAX_CONSOLE_ENTRIES) {
      this.consoleDropped += this.console.length - MAX_CONSOLE_ENTRIES
      this.console.splice(0, this.console.length - MAX_CONSOLE_ENTRIES)
    }
  }
}

function isFailure(e: PreviewNetworkEntry): boolean {
  return e.failed || (typeof e.status === 'number' && e.status >= 400)
}

// ── Redaction + stringify helpers ──────────────────────────────────────────────

/** Header names whose value must never reach an agent's context. */
export function isSensitiveHeader(name: string): boolean {
  const n = name.toLowerCase()
  if (
    n === 'authorization' ||
    n === 'proxy-authorization' ||
    n === 'cookie' ||
    n === 'set-cookie'
  ) {
    return true
  }
  return /(token|secret|password|api[-_]?key|auth|session)/.test(n)
}

/** Query-param keys treated as secrets and blanked in reported URLs. */
const SENSITIVE_PARAM = /(token|secret|password|api[-_]?key|auth|session|sig|signature|key)/i

export function redactHeaders(
  headers?: Record<string, string>
): Record<string, string> | undefined {
  if (!headers) return undefined
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(headers)) {
    out[k] = isSensitiveHeader(k) ? '[redacted]' : truncate(String(v ?? ''), MAX_HEADER_VALUE_CHARS)
  }
  return out
}

export function redactUrl(url: string): string {
  try {
    const u = new URL(url)
    let touched = false
    for (const key of [...u.searchParams.keys()]) {
      if (SENSITIVE_PARAM.test(key)) {
        u.searchParams.set(key, '[redacted]')
        touched = true
      }
    }
    return truncate(touched ? u.toString() : url, MAX_URL_CHARS)
  } catch {
    // not a parseable URL (e.g. about:srcdoc fragments): nothing to redact, keep as-is
    return truncate(url, MAX_URL_CHARS)
  }
}

function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max)}…` : s
}

function truncateText(s: string): string {
  return s.length > MAX_CONSOLE_TEXT_CHARS
    ? `${s.slice(0, MAX_CONSOLE_TEXT_CHARS)}… (truncated)`
    : s
}

function stringifyArg(arg: CdpRemoteObject): string {
  if (arg.type === 'string') return String(arg.value ?? '')
  if (arg.type === 'number' || arg.type === 'boolean') return String(arg.value)
  if (arg.type === 'undefined') return 'undefined'
  if (arg.description) return arg.description
  if (arg.preview?.description) return arg.preview.description
  if (arg.value !== undefined) {
    try {
      return JSON.stringify(arg.value)
    } catch {
      // circular or BigInt value: JSON.stringify throws, so show the plain string form
      return String(arg.value)
    }
  }
  return `[${arg.type}]`
}

function mapConsoleType(type: string): PreviewConsoleLevel {
  switch (type) {
    case 'error':
    case 'assert':
      return 'error'
    case 'warning':
      return 'warn'
    case 'debug':
      return 'debug'
    case 'info':
      return 'info'
    default:
      return 'log'
  }
}

// ── Minimal CDP param shapes (the fields we read) ──────────────────────────────

export interface CdpRemoteObject {
  type: string
  value?: unknown
  description?: string
  preview?: { description?: string }
}
interface CdpStackFrame {
  url: string
  lineNumber: number
  functionName: string
}
export interface CdpConsoleApiCalled {
  type: string
  args: CdpRemoteObject[]
  timestamp: number
  stackTrace?: { callFrames: CdpStackFrame[] }
}
export interface CdpExceptionThrown {
  timestamp: number
  exceptionDetails: {
    text: string
    lineNumber?: number
    url?: string
    exception?: { description?: string; className?: string }
    stackTrace?: { callFrames: CdpStackFrame[] }
  }
}
export interface CdpRequestWillBeSent {
  requestId: string
  timestamp: number
  /** Epoch seconds; `timestamp` is monotonic. */
  wallTime?: number
  type?: string
  request: { url: string; method: string; headers?: Record<string, string> }
  /** Present when this request is a redirect hop of an earlier one with the same id. */
  redirectResponse?: { url: string; status: number; mimeType?: string }
}
export interface CdpResponseReceived {
  requestId: string
  type?: string
  response: { url: string; status: number; mimeType: string }
}
export interface CdpLoadingFinished {
  requestId: string
  timestamp: number
  encodedDataLength: number
}
export interface CdpLoadingFailed {
  requestId: string
  timestamp: number
  errorText: string
  canceled?: boolean
  type?: string
}
