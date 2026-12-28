// All four insight categories are normalized into InsightEvent at the main-process bridge
// (`InsightsBridge`), so the renderer receives one chronologically sorted feed.

export type InsightCategory = 'error' | 'network' | 'console' | 'a11y'

export type InsightSeverity = 'info' | 'warn' | 'error'

/** Single source of truth for where Insights is mounted per space. */
export type InsightsHostMode = 'closed' | 'docked' | 'panel'

/** Edge inside the Browser panel where docked Insights attaches. */
export type InsightsDockEdge = 'bottom' | 'right'

/**
 * Minimal CDP stack-trace representation: the subset of `Runtime.StackTrace` that the bridge
 * preserves. Full protocol fidelity is deliberately not a goal; abstract, don't clone.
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

export interface InsightEvent {
  /** Monotonic, bridge-assigned id. Stable across the session. */
  id: string
  /** CDP-sourced timestamp (ms since epoch). */
  timestamp: number
  category: InsightCategory
  severity: InsightSeverity
  /**
   * Preview session this event came from. Its id matches the session id of the preview session
   * layer.
   */
  sessionId: string
  /** Browser tab this event came from. */
  tabId?: string
  /** Short, feed-row-sized summary. One line, no formatting. */
  summary: string
  /** Category-specific payload. Discriminated by `category`. */
  detail: InsightDetail
}

export type A11yImpact = 'critical' | 'serious' | 'moderate' | 'minor'

export const A11Y_IMPACTS: readonly A11yImpact[] = [
  'critical',
  'serious',
  'moderate',
  'minor'
] as const

export type A11yCategory = 'contrast' | 'aria' | 'landmarks' | 'headings' | 'keyboard' | 'other'

export const A11Y_CATEGORIES: readonly A11yCategory[] = [
  'contrast',
  'aria',
  'landmarks',
  'headings',
  'keyboard',
  'other'
] as const

export interface A11ySourceBinding {
  file: string
  line: number
  column?: number
  componentName?: string
}

export interface A11yFinding {
  id: string
  ruleId: string
  impact: A11yImpact
  category: A11yCategory
  summary: string
  failureSummary?: string
  helpUrl?: string
  selector: string
  snippet: string
  rect?: { x: number; y: number; width: number; height: number }
  axRole?: string
  axName?: string
  backendNodeId?: number
  sourceBinding?: A11ySourceBinding
}

export interface A11yAuditResult {
  sessionId: string
  tabId: string | null
  url: string
  auditedAt: number
  durationMs: number
  engine: 'axe+cdp' | 'cdp-fallback'
  findings: A11yFinding[]
  counts: Record<A11yImpact, number>
  passedRulesCount: number
}

export type A11yHighlightRequest =
  | { selector: string; backendNodeId?: number; scrollIntoView?: boolean; impact?: A11yImpact }
  | { clear: true }

export function classifyA11yCategory(ruleId: string, tags: readonly string[] = []): A11yCategory {
  const id = ruleId.toLowerCase()
  const tagSet = new Set(tags.map((t) => t.toLowerCase()))

  if (id.includes('contrast') || tagSet.has('cat.color')) return 'contrast'
  if (id.includes('heading') || id === 'page-has-heading-one' || id === 'empty-heading') {
    return 'headings'
  }
  if (id.includes('landmark') || id === 'region' || id === 'bypass' || id === 'skip-link') {
    return 'landmarks'
  }
  if (
    id.includes('focus') ||
    id.includes('tabindex') ||
    id.includes('keyboard') ||
    id.includes('accesskey') ||
    id.includes('nested-interactive') ||
    id.includes('scrollable-region-focusable') ||
    tagSet.has('cat.keyboard')
  ) {
    return 'keyboard'
  }
  if (
    id.includes('aria') ||
    id.includes('label') ||
    id.includes('alt') ||
    id.includes('name') ||
    id.includes('title') ||
    id.includes('role') ||
    tagSet.has('cat.aria') ||
    tagSet.has('cat.forms') ||
    tagSet.has('cat.name-role-value')
  ) {
    return 'aria'
  }
  return 'other'
}

export const INSIGHTS_CHANNELS = {
  /**
   * Push: main → renderer, an ordered batch of new events and in-place updates
   * (network lifecycle), coalesced over a short flush window.
   */
  BATCH: 'preview:insights:batch',
  /** Request: renderer → main, enable CDP domains for insights. */
  ENABLE: 'preview:insights:enable',
  /** Request: renderer → main, disable CDP domains for insights. */
  DISABLE: 'preview:insights:disable',
  /** Request: renderer → main, run on-demand accessibility audit on active tab. */
  RUN_A11Y_AUDIT: 'preview:insights:a11y:run',
  /** Request: renderer → main, highlight or clear an audited DOM node. */
  HIGHLIGHT_A11Y_TARGET: 'preview:insights:a11y:highlight'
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
