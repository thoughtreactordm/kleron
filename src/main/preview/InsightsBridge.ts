// =============================================================================
// Phase X — Preview Mode — InsightsBridge (WS-E)
// =============================================================================
// Main-process module that enables the required CDP domains against an active
// preview session, subscribes to Runtime and Network events, normalizes them
// into the unified InsightEvent shape, and emits them over IPC to the renderer.
//
// Domain claims are idempotent and lifecycle-bound — when the strip is
// collapsed the renderer calls `disable` and the bridge releases its claims.
// The manager refcounts them, so a domain only turns off when no other
// consumer (e.g. the agent readback) still needs it.
//
// Network events are merged by requestId at the bridge layer before the event
// reaches the renderer. `requestWillBeSent` creates the event; later callbacks
// (`responseReceived`, `loadingFinished`, `loadingFailed`) update it in place.
//
// Reference: WS-E — Insights Strip §Architecture (InsightsBridge),
//            §Normalization rules.
// =============================================================================

import type { BrowserWindow } from 'electron'
import { getPreviewSessionManager } from './PreviewSessionManager'
import {
  monotonicDurationMs,
  networkWallTimeMs,
  oneBasedLine,
  runtimeTimestampMs
} from './cdpNormalize'
import {
  INSIGHTS_CHANNELS,
  type InsightBatchItem,
  type InsightEvent,
  type InsightEventUpdate,
  type InsightSeverity,
  type CdpStackTrace,
  type NetworkDetail,
  type ConsoleDetail,
  type ErrorDetail
} from '@shared/preview/insights'

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------

/** Maximum length for the one-line `summary` field before truncation. */
const SUMMARY_MAX_LENGTH = 200

/** Maximum total length for stringified console args. */
const CONSOLE_ARGS_MAX_LENGTH = 2000

/** Maximum length for a single console arg string. */
const CONSOLE_ARG_MAX_LENGTH = 500

/** Domain-claim owner name (see PreviewSessionManager.enableDomain). */
const OWNER = 'insights'

/** Domains the strip needs: console/exceptions and network. */
const DOMAINS = ['Runtime', 'Network'] as const

/**
 * How long events coalesce before one batched IPC send. Short enough that the
 * strip still reads as live, long enough to fold a burst into one message.
 */
const INSIGHTS_FLUSH_WINDOW_MS = 50

// -----------------------------------------------------------------------------
// CDP event type shapes (narrow — only fields we read)
// -----------------------------------------------------------------------------

interface CdpConsoleApiCalled {
  type: string // 'log' | 'info' | 'warn' | 'error' | 'debug' | ...
  args: Array<{
    type: string
    value?: unknown
    description?: string
    preview?: { description?: string }
  }>
  stackTrace?: CdpRawStackTrace
  timestamp: number
}

interface CdpExceptionThrown {
  timestamp: number
  exceptionDetails: {
    text: string
    exception?: { className?: string; description?: string }
    stackTrace?: CdpRawStackTrace
    url?: string
    lineNumber?: number
    columnNumber?: number
  }
}

interface CdpRequestWillBeSent {
  requestId: string
  request: { url: string; method: string }
  /** MonotonicTime, seconds — durations only. */
  timestamp: number
  /** Epoch seconds — the request's absolute start. */
  wallTime?: number
  type?: string
  /** Present when this request is a redirect hop of an earlier one with the same id. */
  redirectResponse?: { url: string; status: number; mimeType?: string }
}

interface CdpResponseReceived {
  requestId: string
  response: { url: string; status: number; mimeType?: string }
  timestamp: number
}

interface CdpLoadingFinished {
  requestId: string
  timestamp: number
  encodedDataLength: number
}

interface CdpLoadingFailed {
  requestId: string
  timestamp: number
  errorText: string
  canceled?: boolean
}

interface CdpRawStackTrace {
  callFrames: Array<{
    functionName: string
    url: string
    lineNumber: number
    columnNumber: number
  }>
}

// -----------------------------------------------------------------------------
// Per-session bridge state
// -----------------------------------------------------------------------------

interface SessionBridgeState {
  sessionId: string
  /** Unsubscribe function returned by PreviewSessionManager.onCdpEvent. */
  unsubscribeCdp: (() => void) | null
  /** Monotonic counter for event ids within this session. */
  eventCounter: number
  /**
   * In-flight network events keyed by CDP requestId, for lifecycle merging.
   * `startMonotonic` is the request's MonotonicTime (seconds), for durations.
   */
  pendingNetwork: Map<string, { eventId: string; startMonotonic: number }>
  /** Whether the strip wants this session's events (pushed via IPC batch). */
  uiEnabled: boolean
  /** In-process observers (e.g. BR8 micro-recording correlation). */
  observers: Set<(item: InsightBatchItem) => void>
}

// -----------------------------------------------------------------------------
// InsightsBridge
// -----------------------------------------------------------------------------

/**
 * Per-session bridge that enables CDP domains and normalizes protocol events
 * into `InsightEvent` payloads pushed to the renderer via IPC.
 *
 * The bridge does NOT own a store — it is a stateless normalizer that emits
 * events. The renderer's `useInsightsFeedStore` owns retention, filtering, and
 * display. The only state held here is the pending-network map for lifecycle
 * merging and the event counter for monotonic ids.
 */
export class InsightsBridge {
  private sessions = new Map<string, SessionBridgeState>()
  private getMainWindow: () => BrowserWindow | null
  private pending: Array<{ sessionId: string; item: InsightBatchItem }> = []
  private flushTimer: ReturnType<typeof setTimeout> | null = null

  constructor(getMainWindow: () => BrowserWindow | null) {
    this.getMainWindow = getMainWindow
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  /**
   * Claim the Runtime and Network domains for a session and start listening.
   * Idempotent. The subscription and claims live on the session, so they keep
   * working across reloads and remounts; if the debugger isn't attached yet,
   * the domains are enabled on attach, before the first page load.
   */
  async enable(sessionId: string): Promise<void> {
    let state = this.sessions.get(sessionId)
    if (state?.uiEnabled) return

    const manager = getPreviewSessionManager()
    if (!manager.get(sessionId)) {
      throw new Error(`[InsightsBridge] no session id="${sessionId}"`)
    }

    if (!state) {
      state = {
        sessionId,
        unsubscribeCdp: null,
        eventCounter: 0,
        pendingNetwork: new Map(),
        uiEnabled: false,
        observers: new Set()
      }
      this.sessions.set(sessionId, state)
    }
    state.uiEnabled = true
    await this.ensureListening(sessionId, state)
  }

  /**
   * Stop listening and release this bridge's domain claims if no in-process
   * recording observer still needs them. Idempotent.
   */
  async disable(sessionId: string): Promise<void> {
    const state = this.sessions.get(sessionId)
    if (!state?.uiEnabled) return
    state.uiEnabled = false
    this.pending = this.pending.filter((entry) => entry.sessionId !== sessionId)
    await this.teardownIfUnused(sessionId, state)
  }

  /**
   * Subscribe an in-process listener (used by BR8 micro-recordings) to live
   * console/network/error events even when the Insights UI panel is closed.
   * Returns an idempotent async unsubscribe function.
   */
  async subscribeRecording(
    sessionId: string,
    listener: (item: InsightBatchItem) => void
  ): Promise<() => Promise<void>> {
    const manager = getPreviewSessionManager()
    if (!manager.get(sessionId)) {
      throw new Error(`[InsightsBridge] no session id="${sessionId}"`)
    }

    let state = this.sessions.get(sessionId)
    if (!state) {
      state = {
        sessionId,
        unsubscribeCdp: null,
        eventCounter: 0,
        pendingNetwork: new Map(),
        uiEnabled: false,
        observers: new Set()
      }
      this.sessions.set(sessionId, state)
    }
    state.observers.add(listener)
    await this.ensureListening(sessionId, state)

    let active = true
    return async () => {
      if (!active) return
      active = false
      const current = this.sessions.get(sessionId)
      if (!current) return
      current.observers.delete(listener)
      await this.teardownIfUnused(sessionId, current)
    }
  }

  private async ensureListening(sessionId: string, state: SessionBridgeState): Promise<void> {
    if (state.unsubscribeCdp) return
    const manager = getPreviewSessionManager()
    state.unsubscribeCdp = manager.onCdpEvent(sessionId, (method, params) => {
      this.handleCdpEvent(sessionId, method, params)
    })

    await Promise.all(
      DOMAINS.map((domain) =>
        manager.enableDomain(sessionId, domain, OWNER).catch((e) => {
          console.warn(`[InsightsBridge] ${domain}.enable failed:`, e)
        })
      )
    )
  }

  private async teardownIfUnused(sessionId: string, state: SessionBridgeState): Promise<void> {
    if (state.uiEnabled || state.observers.size > 0) return
    if (!state.unsubscribeCdp) return

    state.unsubscribeCdp()
    state.unsubscribeCdp = null
    state.pendingNetwork.clear()

    const manager = getPreviewSessionManager()
    await Promise.all(DOMAINS.map((domain) => manager.disableDomain(sessionId, domain, OWNER)))
  }

  /**
   * Drop per-document state when the session's view is torn down (stop,
   * crash, fail, sleep — every path goes through disposeView). Requests still
   * in flight will never finish. The subscription and claims are kept, so a
   * restarted session keeps feeding an open strip.
   */
  dropViewState(sessionId: string): void {
    this.sessions.get(sessionId)?.pendingNetwork.clear()
    this.pending = this.pending.filter((entry) => entry.sessionId !== sessionId)
  }

  /**
   * Drop in-flight network and unflushed batch entries when the session switches
   * active Browser tabs so stale events never bleed into the newly focused tab.
   */
  rebindTab(sessionId: string): void {
    this.sessions.get(sessionId)?.pendingNetwork.clear()
    this.pending = this.pending.filter((entry) => entry.sessionId !== sessionId)
  }

  /**
   * Check whether insights are currently enabled for a session.
   */
  isEnabled(sessionId: string): boolean {
    return this.sessions.get(sessionId)?.uiEnabled ?? false
  }

  // ---------------------------------------------------------------------------
  // CDP event router
  // ---------------------------------------------------------------------------

  private handleCdpEvent(sessionId: string, method: string, params: unknown): void {
    switch (method) {
      case 'Runtime.consoleAPICalled':
        this.handleConsoleApi(sessionId, params as CdpConsoleApiCalled)
        break
      case 'Runtime.exceptionThrown':
        this.handleExceptionThrown(sessionId, params as CdpExceptionThrown)
        break
      case 'Network.requestWillBeSent':
        this.handleRequestWillBeSent(sessionId, params as CdpRequestWillBeSent)
        break
      case 'Network.responseReceived':
        this.handleResponseReceived(sessionId, params as CdpResponseReceived)
        break
      case 'Network.loadingFinished':
        this.handleLoadingFinished(sessionId, params as CdpLoadingFinished)
        break
      case 'Network.loadingFailed':
        this.handleLoadingFailed(sessionId, params as CdpLoadingFailed)
        break
    }
  }

  // ---------------------------------------------------------------------------
  // Console events → ConsoleDetail
  // ---------------------------------------------------------------------------

  private handleConsoleApi(sessionId: string, params: CdpConsoleApiCalled): void {
    const level = mapConsoleLevel(params.type)
    const args = params.args.map((a) => stringifyArg(a)).slice(0, 10)
    const summary = truncate(args.join(' '), SUMMARY_MAX_LENGTH)

    const detail: ConsoleDetail = {
      category: 'console',
      level,
      args: truncateArgs(args),
      stackTrace: params.stackTrace ? normalizeStackTrace(params.stackTrace) : undefined,
      sourceUrl: params.stackTrace?.callFrames[0]?.url,
      lineNumber: oneBasedLine(params.stackTrace?.callFrames[0]?.lineNumber)
    }

    this.emit(sessionId, {
      timestamp: runtimeTimestampMs(params.timestamp),
      category: 'console',
      severity: consoleLevelToSeverity(level),
      summary,
      detail
    })
  }

  // ---------------------------------------------------------------------------
  // Error events → ErrorDetail
  // ---------------------------------------------------------------------------

  private handleExceptionThrown(sessionId: string, params: CdpExceptionThrown): void {
    const ex = params.exceptionDetails
    const errorType = ex.exception?.className
    const message = ex.exception?.description ?? ex.text
    const summary = truncate(errorType ? `${errorType}: ${message}` : message, SUMMARY_MAX_LENGTH)

    const detail: ErrorDetail = {
      category: 'error',
      message,
      errorType,
      stackTrace: ex.stackTrace ? normalizeStackTrace(ex.stackTrace) : undefined,
      sourceUrl: ex.url,
      lineNumber: oneBasedLine(ex.lineNumber),
      columnNumber: ex.columnNumber
    }

    this.emit(sessionId, {
      timestamp: runtimeTimestampMs(params.timestamp),
      category: 'error',
      severity: 'error',
      summary,
      detail
    })
  }

  // ---------------------------------------------------------------------------
  // Network events → NetworkDetail (lifecycle-merged by requestId)
  // ---------------------------------------------------------------------------

  private handleRequestWillBeSent(sessionId: string, params: CdpRequestWillBeSent): void {
    const state = this.sessions.get(sessionId)
    if (!state) return

    // A redirect reuses the requestId: close the previous hop with the
    // redirect status rather than orphaning it as a row that never finishes.
    const previous = params.redirectResponse
      ? state.pendingNetwork.get(params.requestId)
      : undefined
    if (previous && params.redirectResponse) {
      const { status, url, mimeType } = params.redirectResponse
      this.emitUpdate(sessionId, {
        id: previous.eventId,
        patch: {
          severity: status >= 400 ? 'error' : 'info',
          summary: `${status} ${truncate(url, SUMMARY_MAX_LENGTH - 4)}`,
          detail: {
            status,
            mimeType,
            durationMs: monotonicDurationMs(previous.startMonotonic, params.timestamp)
          }
        }
      })
    }

    const eventId = this.nextEventId(state)
    // Wall clock, so network rows sort against console rows (Runtime epoch ms).
    const timestamp = networkWallTimeMs(params.wallTime, Date.now())

    state.pendingNetwork.set(params.requestId, {
      eventId,
      startMonotonic: params.timestamp
    })

    const detail: NetworkDetail = {
      category: 'network',
      requestId: params.requestId,
      method: params.request.method,
      url: params.request.url
    }

    const summary = `${params.request.method} ${truncate(params.request.url, SUMMARY_MAX_LENGTH - params.request.method.length - 1)}`

    this.emitRaw(sessionId, {
      id: eventId,
      timestamp,
      category: 'network',
      severity: 'info',
      sessionId,
      summary,
      detail
    })
  }

  private handleResponseReceived(sessionId: string, params: CdpResponseReceived): void {
    const state = this.sessions.get(sessionId)
    if (!state) return

    const pending = state.pendingNetwork.get(params.requestId)
    if (!pending) return // response for a request we didn't see (pre-enable)

    const severity: InsightSeverity = params.response.status >= 400 ? 'error' : 'info'
    const summary = `${params.response.status} ${truncate(params.response.url, SUMMARY_MAX_LENGTH - 4)}`

    this.emitUpdate(sessionId, {
      id: pending.eventId,
      patch: {
        severity,
        summary,
        detail: {
          status: params.response.status,
          mimeType: params.response.mimeType
        }
      }
    })
  }

  private handleLoadingFinished(sessionId: string, params: CdpLoadingFinished): void {
    const state = this.sessions.get(sessionId)
    if (!state) return

    const pending = state.pendingNetwork.get(params.requestId)
    if (!pending) return

    const durationMs = monotonicDurationMs(pending.startMonotonic, params.timestamp)

    this.emitUpdate(sessionId, {
      id: pending.eventId,
      patch: {
        detail: {
          durationMs,
          sizeBytes: params.encodedDataLength
        }
      }
    })

    state.pendingNetwork.delete(params.requestId)
  }

  private handleLoadingFailed(sessionId: string, params: CdpLoadingFailed): void {
    const state = this.sessions.get(sessionId)
    if (!state) return

    const pending = state.pendingNetwork.get(params.requestId)
    if (!pending) return

    const durationMs = monotonicDurationMs(pending.startMonotonic, params.timestamp)

    this.emitUpdate(sessionId, {
      id: pending.eventId,
      patch: {
        severity: params.canceled ? 'warn' : 'error',
        summary: params.canceled
          ? `(canceled) ${params.errorText}`
          : `(failed) ${params.errorText}`,
        detail: {
          durationMs,
          failed: true,
          failureText: params.errorText
        }
      }
    })

    state.pendingNetwork.delete(params.requestId)
  }

  // ---------------------------------------------------------------------------
  // Event emission (main → renderer via IPC)
  // ---------------------------------------------------------------------------

  private emit(sessionId: string, fields: Omit<InsightEvent, 'id' | 'sessionId'>): void {
    const state = this.sessions.get(sessionId)
    if (!state) return
    const tabId = getPreviewSessionManager().getActiveTabId(sessionId) ?? undefined

    const event: InsightEvent = {
      id: this.nextEventId(state),
      sessionId,
      ...(tabId ? { tabId } : {}),
      ...fields
    }
    this.emitRaw(sessionId, event)
  }

  private emitRaw(sessionId: string, event: InsightEvent): void {
    this.enqueue(sessionId, { kind: 'event', event })
  }

  private emitUpdate(sessionId: string, update: InsightEventUpdate): void {
    this.enqueue(sessionId, { kind: 'update', update })
  }

  // A chatty page logs or fetches far faster than the strip can usefully
  // repaint, and each network request alone produces up to three messages.
  // Coalesce everything over a short window into one IPC send. Items carry
  // their own sessionId, so one bridge-wide FIFO keeps ordering across
  // sessions and keeps each update behind the event it patches.
  private enqueue(sessionId: string, item: InsightBatchItem): void {
    const state = this.sessions.get(sessionId)
    if (state && state.observers.size > 0) {
      for (const observer of state.observers) {
        try {
          observer(item)
        } catch (err) {
          console.warn('[InsightsBridge] recording observer threw:', err)
        }
      }
    }
    if (!state?.uiEnabled) return
    this.pending.push({ sessionId, item })
    if (this.flushTimer) return
    this.flushTimer = setTimeout(() => this.flush(), INSIGHTS_FLUSH_WINDOW_MS)
  }

  private flush(): void {
    this.flushTimer = null
    const batch = this.pending.map((entry) => entry.item)
    this.pending = []
    if (batch.length === 0) return
    const window = this.getMainWindow()
    if (!window || window.isDestroyed()) return
    window.webContents.send(INSIGHTS_CHANNELS.BATCH, batch)
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private nextEventId(state: SessionBridgeState): string {
    state.eventCounter += 1
    return `insight-${state.sessionId.slice(0, 8)}-${state.eventCounter}`
  }
}

// =============================================================================
// Pure utility functions
// =============================================================================

function truncate(s: string, max: number): string {
  if (s.length <= max) return s
  return s.slice(0, max - 1) + '…'
}

function truncateArgs(args: string[]): string[] {
  let totalLen = 0
  const result: string[] = []
  for (const arg of args) {
    const truncated = truncate(arg, CONSOLE_ARG_MAX_LENGTH)
    totalLen += truncated.length
    if (totalLen > CONSOLE_ARGS_MAX_LENGTH) {
      result.push(truncate(truncated, CONSOLE_ARGS_MAX_LENGTH - (totalLen - truncated.length)))
      break
    }
    result.push(truncated)
  }
  return result
}

function stringifyArg(arg: {
  type: string
  value?: unknown
  description?: string
  preview?: { description?: string }
}): string {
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

function mapConsoleLevel(type: string): ConsoleDetail['level'] {
  switch (type) {
    case 'log':
      return 'log'
    case 'info':
      return 'info'
    case 'warning':
      return 'warn'
    case 'error':
      return 'error'
    case 'debug':
      return 'debug'
    default:
      return 'log'
  }
}

function consoleLevelToSeverity(level: ConsoleDetail['level']): InsightSeverity {
  switch (level) {
    case 'error':
      return 'error'
    case 'warn':
      return 'warn'
    default:
      return 'info'
  }
}

function normalizeStackTrace(raw: CdpRawStackTrace): CdpStackTrace {
  return {
    callFrames: raw.callFrames.map((f) => ({
      functionName: f.functionName,
      url: f.url,
      lineNumber: f.lineNumber,
      columnNumber: f.columnNumber
    }))
  }
}

// =============================================================================
// Singleton
// =============================================================================

let instance: InsightsBridge | null = null

export function getInsightsBridge(): InsightsBridge {
  if (!instance) {
    throw new Error('[InsightsBridge] not initialized — call initInsightsBridge first')
  }
  return instance
}

export function initInsightsBridge(getMainWindow: () => BrowserWindow | null): InsightsBridge {
  if (instance) return instance
  const bridge = new InsightsBridge(getMainWindow)
  instance = bridge
  const manager = getPreviewSessionManager()
  manager.on('session:view-disposed', (e: { sessionId: string }) =>
    bridge.dropViewState(e.sessionId)
  )
  manager.on('session:tab-switched', (e: { sessionId: string }) => bridge.rebindTab(e.sessionId))
  return bridge
}
