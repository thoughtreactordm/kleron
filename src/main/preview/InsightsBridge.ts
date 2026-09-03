// =============================================================================
// Phase X — Preview Mode — InsightsBridge (WS-E)
// =============================================================================
// Main-process module that enables the required CDP domains against an active
// preview session, subscribes to Runtime and Network events, normalizes them
// into the unified InsightEvent shape, and emits them over IPC to the renderer.
//
// Domain enabling is idempotent and lifecycle-bound — when the strip is
// collapsed the renderer calls `disable`, CDP domains are turned off, and the
// hot path pays nothing. Re-enabling on show is cheap.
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
import { getPreviewReadback } from './previewReadback'
import {
  INSIGHTS_CHANNELS,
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
  timestamp: number
  type?: string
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
  /** In-flight network events keyed by CDP requestId, for lifecycle merging. */
  pendingNetwork: Map<string, { eventId: string; startTimestamp: number }>
  /** Whether CDP domains are currently enabled. */
  enabled: boolean
}

// -----------------------------------------------------------------------------
// InsightsBridge
// -----------------------------------------------------------------------------

/**
 * Per-session bridge that enables CDP domains and normalizes protocol events
 * into `InsightEvent` payloads pushed to the renderer via IPC.
 *
 * The bridge does NOT own a store — it is a stateless normalizer that emits
 * events. The renderer's `useInsightsStore` owns retention, filtering, and
 * display. The only state held here is the pending-network map for lifecycle
 * merging and the event counter for monotonic ids.
 */
export class InsightsBridge {
  private sessions = new Map<string, SessionBridgeState>()
  private getMainWindow: () => BrowserWindow | null

  constructor(getMainWindow: () => BrowserWindow | null) {
    this.getMainWindow = getMainWindow
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  /**
   * Enable CDP domains (Runtime, Network) for a session and start listening
   * for events. Idempotent — calling enable on an already-enabled session is
   * a no-op.
   */
  async enable(sessionId: string): Promise<void> {
    let state = this.sessions.get(sessionId)
    if (state?.enabled) return

    const manager = getPreviewSessionManager()
    const session = manager.get(sessionId)
    if (!session) {
      throw new Error(`[InsightsBridge] no session id="${sessionId}"`)
    }
    if (!session.debuggerAttached) {
      throw new Error(`[InsightsBridge] session id="${sessionId}" debugger not attached`)
    }

    // Initialize state if this is the first enable for this session
    if (!state) {
      state = {
        sessionId,
        unsubscribeCdp: null,
        eventCounter: 0,
        pendingNetwork: new Map(),
        enabled: false
      }
      this.sessions.set(sessionId, state)
    }

    // Enable CDP domains — idempotent per protocol spec
    try {
      await manager.sendCommand(sessionId, 'Runtime.enable')
    } catch (e) {
      console.warn('[InsightsBridge] Runtime.enable failed:', e)
    }
    try {
      await manager.sendCommand(sessionId, 'Network.enable')
    } catch (e) {
      console.warn('[InsightsBridge] Network.enable failed:', e)
    }

    // Subscribe to CDP events
    state.unsubscribeCdp = manager.onCdpEvent(sessionId, (method, params) => {
      this.handleCdpEvent(sessionId, method, params)
    })

    state.enabled = true
  }

  /**
   * Disable CDP domains and stop listening. Idempotent.
   */
  async disable(sessionId: string): Promise<void> {
    const state = this.sessions.get(sessionId)
    if (!state?.enabled) return

    // Unsubscribe from CDP events first
    if (state.unsubscribeCdp) {
      state.unsubscribeCdp()
      state.unsubscribeCdp = null
    }

    // Disable CDP domains — best-effort, session may already be gone. But defer
    // to the preview-readback collector when it's live: it owns Runtime/Network
    // for the agent's console/network buffer, and turning them off here (on
    // panel collapse) would blind a capture that's still running. Its own
    // detach handles the domains when the session ends.
    const manager = getPreviewSessionManager()
    if (!getPreviewReadback().isCollecting(sessionId)) {
      try {
        await manager.sendCommand(sessionId, 'Runtime.disable')
      } catch {
        // Session may have been destroyed — safe to swallow
      }
      try {
        await manager.sendCommand(sessionId, 'Network.disable')
      } catch {
        // Session may have been destroyed — safe to swallow
      }
    }

    state.enabled = false
  }

  /**
   * Tear down all state for a session. Called when the preview session ends.
   */
  destroy(sessionId: string): void {
    const state = this.sessions.get(sessionId)
    if (!state) return

    if (state.unsubscribeCdp) {
      state.unsubscribeCdp()
    }
    this.sessions.delete(sessionId)
  }

  /**
   * Check whether insights are currently enabled for a session.
   */
  isEnabled(sessionId: string): boolean {
    return this.sessions.get(sessionId)?.enabled ?? false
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
      lineNumber: params.stackTrace?.callFrames[0]?.lineNumber
    }

    this.emit(sessionId, {
      timestamp: cdpTimestampToMs(params.timestamp),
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
      lineNumber: ex.lineNumber,
      columnNumber: ex.columnNumber
    }

    this.emit(sessionId, {
      timestamp: cdpTimestampToMs(params.timestamp),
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

    const eventId = this.nextEventId(state)
    const timestamp = cdpTimestampToMs(params.timestamp)

    state.pendingNetwork.set(params.requestId, {
      eventId,
      startTimestamp: timestamp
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

    const durationMs = cdpTimestampToMs(params.timestamp) - pending.startTimestamp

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

    const durationMs = cdpTimestampToMs(params.timestamp) - pending.startTimestamp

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

    const event: InsightEvent = {
      id: this.nextEventId(state),
      sessionId,
      ...fields
    }
    this.emitRaw(sessionId, event)
  }

  private emitRaw(_sessionId: string, event: InsightEvent): void {
    const window = this.getMainWindow()
    if (!window || window.isDestroyed()) return
    window.webContents.send(INSIGHTS_CHANNELS.EVENT, event)
  }

  private emitUpdate(_sessionId: string, update: InsightEventUpdate): void {
    const window = this.getMainWindow()
    if (!window || window.isDestroyed()) return
    window.webContents.send(INSIGHTS_CHANNELS.EVENT_UPDATE, update)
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

/**
 * CDP timestamps are seconds since epoch (floating point). Convert to ms.
 */
function cdpTimestampToMs(cdpTimestamp: number): number {
  return Math.round(cdpTimestamp * 1000)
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
  instance = new InsightsBridge(getMainWindow)
  return instance
}
