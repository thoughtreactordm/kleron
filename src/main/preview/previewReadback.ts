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
// subscribes when a session goes `ready` and holds a bounded ring the tools read
// back. (InsightsBridge.disable defers to us so its panel closing doesn't turn
// the domains off underneath a live capture — see InsightsBridge.disable.)
//
// This module owns only the lifecycle wiring — domain enable, CDP subscription,
// and the settings gate. The bounded/redacted ring itself lives in the
// electron-free previewReadbackBuffer so it can be unit tested.
//
// Timestamps are stamped with Date.now() at receipt, not read from CDP: the
// protocol mixes wall-clock (Runtime.Timestamp, ms) and monotonic (Network,
// seconds) clocks, and receipt time is what the agent's `since` cursor is
// actually relative to.
// =============================================================================

import { getPreviewSessionManager } from './PreviewSessionManager'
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

class PreviewReadbackCollector {
  private readonly sessions = new Map<string, SessionState>()
  private started = false

  /** Subscribe to session lifecycle and attach to any already-live sessions. */
  start(): void {
    if (this.started) return
    this.started = true
    const manager = getPreviewSessionManager()
    manager.on(
      'session:changed',
      (session: { id: string; status: string; debuggerAttached: boolean }) => {
        this.onSessionChanged(session.id, session.status, session.debuggerAttached)
      }
    )
    // A session may already be ready if the collector starts after preview does.
    for (const s of manager.list()) {
      this.onSessionChanged(s.id, s.status, s.debuggerAttached)
    }
  }

  private onSessionChanged(sessionId: string, status: string, debuggerAttached: boolean): void {
    const live = status === 'ready' && debuggerAttached
    const collecting = this.sessions.get(sessionId)?.unsubscribe != null
    if (live && !collecting) {
      this.attach(sessionId)
    } else if (!live && collecting) {
      // Keep the buffer (a just-crashed session's final errors stay readable);
      // only drop the subscription, which would throw once the debugger detaches.
      this.detach(sessionId)
    }
  }

  /** True while this session's domains are owned by the collector (InsightsBridge defers). */
  isCollecting(sessionId: string): boolean {
    return this.sessions.get(sessionId)?.unsubscribe != null
  }

  private attach(sessionId: string): void {
    // Feature-gated: enabling Network domain disables the page's disk cache, so
    // don't pay that cost (or subscribe at all) when agents can't drive preview.
    if (!safeBool('agents.preview.control', true)) return

    const manager = getPreviewSessionManager()
    // Fresh page context on (re)attach — a session that restarted should not
    // hand the agent a previous run's log.
    const state: SessionState = { buffer: new PreviewSessionBuffer(), unsubscribe: null }
    this.sessions.set(sessionId, state)

    try {
      // Subscribe synchronously so a burst of session:changed events can't race a
      // second attach onto the same session and double-count every console line.
      state.unsubscribe = manager.onCdpEvent(sessionId, (method, params) => {
        this.handleCdpEvent(state.buffer, method, params)
      })
    } catch {
      // Debugger detached between the ready signal and here — leave the (empty)
      // buffer so a read reports "nothing captured" rather than "no session".
      state.unsubscribe = null
      return
    }

    // Enable the domains the buffer needs (idempotent per CDP). Fire-and-forget:
    // the listener is already registered, and events only start flowing once the
    // domain is enabled, so there's nothing to miss by not awaiting.
    void manager.sendCommand(sessionId, 'Runtime.enable').catch(() => undefined)
    void manager.sendCommand(sessionId, 'Network.enable').catch(() => undefined)
  }

  private detach(sessionId: string): void {
    const state = this.sessions.get(sessionId)
    if (!state?.unsubscribe) return
    try {
      state.unsubscribe()
    } catch {
      // already gone
    }
    state.unsubscribe = null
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

  /** Test/teardown hook — drop a session's buffers entirely. */
  forget(sessionId: string): void {
    this.detach(sessionId)
    this.sessions.delete(sessionId)
  }
}

function safeBool(key: Parameters<typeof settingsService.get>[0], fallback: boolean): boolean {
  try {
    return settingsService.get(key) as boolean
  } catch {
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
