// InsightsBridge — enables CDP domains and forwards inspector events for a preview session.
import { serializeError } from '@shared/diagnostics'
import { recordDiagnostic } from '../diagnostics/record'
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

const SUMMARY_MAX_LENGTH = 200

const CONSOLE_ARGS_MAX_LENGTH = 2000

const CONSOLE_ARG_MAX_LENGTH = 500

const OWNER = 'insights'

const DOMAINS = ['Runtime', 'Network'] as const

const INSIGHTS_FLUSH_WINDOW_MS = 50

interface CdpConsoleApiCalled {
  type: string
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

  wallTime?: number
  type?: string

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

interface SessionBridgeState {
  sessionId: string

  unsubscribeCdp: (() => void) | null

  eventCounter: number

  pendingNetwork: Map<string, { eventId: string; startMonotonic: number }>
  /** Whether the strip wants this session's events (pushed via IPC batch). */
  uiEnabled: boolean
  /** In-process observers, such as micro-recording correlation. */
  observers: Set<(item: InsightBatchItem) => void>
}

export class InsightsBridge {
  private sessions = new Map<string, SessionBridgeState>()
  private getMainWindow: () => BrowserWindow | null
  private pending: Array<{ sessionId: string; item: InsightBatchItem }> = []
  private flushTimer: ReturnType<typeof setTimeout> | null = null

  constructor(getMainWindow: () => BrowserWindow | null) {
    this.getMainWindow = getMainWindow
  }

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
   * Subscribes an in-process listener, used by micro-recordings, to live console, network and
   * error events even when the Insights UI panel is closed. Returns an idempotent async
   * unsubscribe function.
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
          recordDiagnostic({
            level: 'warn',
            tag: 'preview:insights',
            msg: 'enabling a CDP domain failed',
            data: { sessionId, domain, error: serializeError(e) }
          })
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
   * Requests still in flight will never finish once the view is gone. The subscription and claims
   * are kept, so a restarted session keeps feeding an open strip.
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

  isEnabled(sessionId: string): boolean {
    return this.sessions.get(sessionId)?.uiEnabled ?? false
  }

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

  private handleExceptionThrown(sessionId: string, params: CdpExceptionThrown): void {
    const ex = params.exceptionDetails
    const errorType = ex.exception?.className
    const message = ex.exception?.description ?? ex.text
    // For Error objects CDP's description already starts with the class name.
    const summary = truncate(
      errorType && !message.startsWith(errorType) ? `${errorType}: ${message}` : message,
      SUMMARY_MAX_LENGTH
    )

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

  private handleRequestWillBeSent(sessionId: string, params: CdpRequestWillBeSent): void {
    const state = this.sessions.get(sessionId)
    if (!state) return

    // A redirect reuses the requestId: close the previous hop with the redirect status rather than
    // orphaning it as a row that never finishes.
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
    if (!pending) return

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

  // A chatty page floods faster than the strip repaints, so messages are coalesced over a short
  // window into one IPC send. Items carry their sessionId, so one bridge-wide FIFO keeps ordering
  // across sessions and each update behind the event it patches.
  private enqueue(sessionId: string, item: InsightBatchItem): void {
    const state = this.sessions.get(sessionId)
    if (state && state.observers.size > 0) {
      for (const observer of state.observers) {
        try {
          observer(item)
        } catch (err) {
          recordDiagnostic({
            level: 'warn',
            tag: 'preview:insights',
            msg: 'recording observer threw',
            data: { sessionId, error: serializeError(err) }
          })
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

  private nextEventId(state: SessionBridgeState): string {
    state.eventCounter += 1
    return `insight-${state.sessionId.slice(0, 8)}-${state.eventCounter}`
  }
}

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
