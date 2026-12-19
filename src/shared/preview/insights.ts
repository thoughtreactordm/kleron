// =============================================================================
// Phase X — Preview Mode — shared Insights types (WS-E)
// =============================================================================
// Imported by main, preload, and renderer. Source of truth for the InsightEvent
// shape and the CDP → InsightEvent normalization contract.
//
// The unified event shape underpins the entire Insights Strip feed. All four
// categories normalize into this shape at the main-process bridge layer
// (InsightsBridge), so the renderer sees one chronologically sorted feed.
//
// Reference: WS-E — Insights Strip §Architecture (InsightEvent shape).
// =============================================================================

// -----------------------------------------------------------------------------
// Category & severity discriminants
// -----------------------------------------------------------------------------

export type InsightCategory = 'error' | 'network' | 'console' | 'a11y'

export type InsightSeverity = 'info' | 'warn' | 'error'

/** Single source of truth for where Insights is mounted per space (BR2). */
export type InsightsHostMode = 'closed' | 'docked' | 'panel'

/** Edge inside the Browser panel where docked Insights attaches (BR2). */
export type InsightsDockEdge = 'bottom' | 'right'

// -----------------------------------------------------------------------------
// Per-category detail payloads (discriminated by `category`)
// -----------------------------------------------------------------------------

/**
 * Minimal CDP stack-trace representation. Matches the subset of
 * `Runtime.StackTrace` that the bridge preserves — full protocol fidelity
 * is deliberately not a goal (§2.10: abstract, don't clone).
 */
export interface CdpStackFrame {
  functionName: string
  url: string
  lineNumber: number
  columnNumber: number
}

export interface CdpStackTrace {
  callFrames: CdpStackFrame[]
}

export interface ConsoleDetail {
  category: 'console'
  level: 'log' | 'info' | 'warn' | 'error' | 'debug'
  /** Stringified, truncated at the bridge layer. */
  args: string[]
  stackTrace?: CdpStackTrace
  sourceUrl?: string
  lineNumber?: number
}

export interface ErrorDetail {
  category: 'error'
  message: string
  errorType?: string // e.g. 'TypeError', 'ReferenceError'
  stackTrace?: CdpStackTrace
  sourceUrl?: string
  lineNumber?: number
  columnNumber?: number
}

export interface NetworkDetail {
  category: 'network'
  /** CDP Network.requestId — used for lifecycle merging. */
  requestId: string
  method: string
  url: string
  /** Populated on responseReceived. */
  status?: number
  mimeType?: string
  durationMs?: number
  sizeBytes?: number
  failed?: boolean
  failureText?: string
}

export interface A11yDetail {
  category: 'a11y'
  /** axe-core rule id, e.g. 'color-contrast'. */
  ruleId: string
  impact: 'minor' | 'moderate' | 'serious' | 'critical'
  /** Short description from axe. */
  help: string
  helpUrl?: string
  /** CSS selector of the offending node. */
  targetSelector: string
  /** Backend node id so the strip can highlight the element via CDP overlay. */
  backendNodeId?: number
}

export type InsightDetail = ConsoleDetail | ErrorDetail | NetworkDetail | A11yDetail

// -----------------------------------------------------------------------------
// InsightEvent — the unified event shape
// -----------------------------------------------------------------------------

export interface InsightEvent {
  /** Monotonic, bridge-assigned id. Stable across the session. */
  id: string
  /** CDP-sourced timestamp (ms since epoch). */
  timestamp: number
  category: InsightCategory
  severity: InsightSeverity
  /** Preview session this event came from (matches WS-C session id). */
  sessionId: string
  /** Browser tab this event came from (WS66-2). */
  tabId?: string
  /** Short, feed-row-sized summary. One line, no formatting. */
  summary: string
  /** Category-specific payload. Discriminated by `category`. */
  detail: InsightDetail
}

// -----------------------------------------------------------------------------
// IPC channel constants & payload contracts (preview:insights:*)
// -----------------------------------------------------------------------------

export const INSIGHTS_CHANNELS = {
  /**
   * Push: main → renderer, an ordered batch of new events and in-place updates
   * (network lifecycle), coalesced over a short flush window.
   */
  BATCH: 'preview:insights:batch',
  /** Request: renderer → main, enable CDP domains for insights. */
  ENABLE: 'preview:insights:enable',
  /** Request: renderer → main, disable CDP domains for insights. */
  DISABLE: 'preview:insights:disable'
} as const

export type InsightsChannel = (typeof INSIGHTS_CHANNELS)[keyof typeof INSIGHTS_CHANNELS]

/** Partial patch to an already-emitted event, keyed by event id. */
export interface InsightEventUpdate {
  id: string
  patch: Partial<Pick<InsightEvent, 'severity' | 'summary'>> & {
    detail?: Partial<NetworkDetail>
  }
}

/**
 * One entry of an INSIGHTS_CHANNELS.BATCH payload. Events and updates share
 * one FIFO so an update never reaches the renderer before the event it patches.
 */
export type InsightBatchItem =
  { kind: 'event'; event: InsightEvent } | { kind: 'update'; update: InsightEventUpdate }
