// =============================================================================
// previewReadback — buffered console + network for the live preview (WS18-3).
// =============================================================================
// The half of the agent loop that lets it *see* what it did. A screenshot shows
// a layout is wrong; the console tells it why (a TypeError, a 404'd chunk), and
// the network list shows which request broke.
//
// Why a dedicated collector rather than reusing InsightsBridge: InsightsBridge
// forwards CDP console/network straight to the renderer's Insights panel and
// keeps *no* replay buffer, and it only enables its domains while that panel is
// open. An agent asking "what errored?" needs the log to already exist —
// captured on session-live, before the tool is ever called. So this collector
// subscribes when the session's debugger attaches (before the first page load)
// and holds a bounded ring the tools read
// back. Domains are claimed through the manager's refcount (enableDomain), so
// the Insights panel closing can't turn them off underneath a live capture.
//
// This module owns only the lifecycle wiring — domain claims, CDP subscription,
// and the settings gate. The bounded/redacted ring itself lives in the
// electron-free previewReadbackBuffer so it can be unit tested.
//
// Timestamps are stamped with Date.now() at receipt, not read from CDP: the
// protocol mixes wall-clock (Runtime.Timestamp, ms) and monotonic (Network,
// seconds) clocks, and receipt time is what the agent's `since` cursor is
// actually relative to.
// =============================================================================

import { getPreviewSessionManager, type DebuggerAttachedEvent } from './PreviewSessionManager'
import { settingsService } from '../services/SettingsService'
import {
  PreviewSessionBuffer,
  type ConsoleReadResult,
  type NetworkReadResult,
  type PreviewConsoleLevel,
  type CdpConsoleApiCalled,
  type CdpExceptionThrown,
  type CdpRequestWillBeSent,
  type CdpResponseReceived,
  type CdpLoadingFinished,
  type CdpLoadingFailed
} from './previewReadbackBuffer'

interface SessionState {
  buffer: PreviewSessionBuffer
  unsubscribe: (() => void) | null
}

/** Domain-claim owner name (see PreviewSessionManager.enableDomain). */
const OWNER = 'readback'

class PreviewReadbackCollector {
  private readonly sessions = new Map<string, SessionState>()
  private started = false

  /** Subscribe to session lifecycle and attach to any already-live sessions. */
  start(): void {
    if (this.started) return
    this.started = true
    const manager = getPreviewSessionManager()
    // Fires before the first loadURL of every mounted view (so first-document
    // console and network land in the buffer) and again on any re-attach.
    manager.on('session:debugger-attached', (event: DebuggerAttachedEvent) => {
      this.arm(event.sessionId, event.freshView)
    })
    manager.on('session:tab-switched', (event: { sessionId: string }) => {
      this.resetBuffer(event.sessionId)
    })
    manager.on('session:changed', (session: { id: string; status: string }) => {
      if (session.status === 'stopped') this.forget(session.id)
    })
    // A session may already be live if the collector starts after preview does.
    const armLive = (): void => {
      for (const s of manager.list()) {
        if (s.debuggerAttached) this.arm(s.id, false)
      }
    }
    armLive()
    // Turning agents.preview.control on attaches to previews already running.
    settingsService.onChange(armLive)
  }

  /**
   * Start (or keep) collecting for a session. The CDP subscription and domain
   * claims live on the session, so they survive reloads and remounts; only a
   * freshly mounted view resets the buffer, so a restarted session does not
   * hand the agent a previous run's log.
   */
  private arm(sessionId: string, freshView: boolean): void {
    // Feature-gated: enabling Network domain disables the page's disk cache, so
    // don't pay that cost (or subscribe at all) when agents can't drive preview.
    if (!safeBool('agents.preview.control', true)) return

    const manager = getPreviewSessionManager()
    let state = this.sessions.get(sessionId)
    if (!state) {
      state = { buffer: new PreviewSessionBuffer(), unsubscribe: null }
      this.sessions.set(sessionId, state)
    } else if (freshView) {
      state.buffer = new PreviewSessionBuffer()
    }
    if (state.unsubscribe) return

    const target = state
    try {
      target.unsubscribe = manager.onCdpEvent(sessionId, (method, params) => {
        this.handleCdpEvent(target.buffer, method, params)
      })
    } catch {
      // Session vanished between the event and here.
      return
    }
    // Claims are refcounted, so Insights closing its panel can't turn these off.
    // Session may be gone or not attached yet; the attach re-enables claimed domains.
    void manager.enableDomain(sessionId, 'Runtime', OWNER).catch(() => undefined)
    void manager.enableDomain(sessionId, 'Network', OWNER).catch(() => undefined)
  }

  private handleCdpEvent(buffer: PreviewSessionBuffer, method: string, params: unknown): void {
    const now = Date.now()
    switch (method) {
      case 'Runtime.consoleAPICalled':
        buffer.recordConsoleApi(params as CdpConsoleApiCalled, now)
        break
      case 'Runtime.exceptionThrown':
        buffer.recordException(params as CdpExceptionThrown, now)
        break
      case 'Network.requestWillBeSent':
        buffer.recordRequest(params as CdpRequestWillBeSent, now)
        break
      case 'Network.responseReceived':
        buffer.recordResponse(params as CdpResponseReceived)
        break
      case 'Network.loadingFinished':
        buffer.recordLoadingFinished(params as CdpLoadingFinished, now)
        break
      case 'Network.loadingFailed':
        buffer.recordLoadingFailed(params as CdpLoadingFailed, now)
        break
    }
  }

  readConsole(
    sessionId: string,
    opts: { since?: number; level?: PreviewConsoleLevel } = {}
  ): ConsoleReadResult {
    const buffer = this.sessions.get(sessionId)?.buffer
    if (!buffer) {
      return {
        running: false,
        errorCount: 0,
        warningCount: 0,
        totalCount: 0,
        droppedCount: 0,
        entries: []
      }
    }
    return buffer.readConsole(opts)
  }

  readNetwork(sessionId: string, opts: { failedOnly?: boolean } = {}): NetworkReadResult {
    const buffer = this.sessions.get(sessionId)?.buffer
    if (!buffer) {
      return { running: false, failedCount: 0, totalCount: 0, droppedCount: 0, entries: [] }
    }
    return buffer.readNetwork(opts)
  }

  /**
   * True while the page has requests in flight (WS18-13): settle won't call a
   * page quiet while it is still fetching a lazy chunk or its data. False when
   * nothing is being captured, so a disabled readback never blocks a settle.
   */
  networkBusy(sessionId: string): boolean {
    return (this.sessions.get(sessionId)?.buffer.networkActivity(Date.now()).inFlight ?? 0) > 0
  }

  /** In-flight count and quiet time for wait_for's networkIdle; null when not capturing. */
  networkActivity(sessionId: string): { inFlight: number; quietForMs: number } | null {
    return this.sessions.get(sessionId)?.buffer.networkActivity(Date.now()) ?? null
  }

  /** Clear captured console/network entries for a session (e.g. on active tab switch). */
  resetBuffer(sessionId: string): void {
    const state = this.sessions.get(sessionId)
    if (state) state.buffer = new PreviewSessionBuffer()
  }

  /** Test/teardown hook — drop a session's buffers, subscription and claims. */
  forget(sessionId: string): void {
    const state = this.sessions.get(sessionId)
    state?.unsubscribe?.()
    this.sessions.delete(sessionId)
    const manager = getPreviewSessionManager()
    void manager.disableDomain(sessionId, 'Runtime', OWNER)
    void manager.disableDomain(sessionId, 'Network', OWNER)
  }
}

function safeBool(key: Parameters<typeof settingsService.get>[0], fallback: boolean): boolean {
  try {
    return settingsService.get(key) as boolean
  } catch {
    // settings not readable (e.g. not loaded yet): use the caller's default
    return fallback
  }
}

// ── Singleton ──────────────────────────────────────────────────────────────────

let instance: PreviewReadbackCollector | null = null

export function getPreviewReadback(): PreviewReadbackCollector {
  if (!instance) instance = new PreviewReadbackCollector()
  return instance
}

/** Wire the collector to preview lifecycle. Call once at main-process startup. */
export function initPreviewReadback(): PreviewReadbackCollector {
  const collector = getPreviewReadback()
  collector.start()
  return collector
}
