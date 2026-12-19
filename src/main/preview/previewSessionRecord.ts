// The per-session state PreviewSessionManager and its helpers share
// (PreviewServerLifecycle, PreviewViewHost, previewRetention), plus the
// public payload types the manager re-exports.

import type { IPty } from 'node-pty'
import type { WebContentsView } from 'electron'
import type { DevServerRun } from './devServerRun'
import type { CdpDomainRefs } from './cdpDomains'
import type { SettleOutcome } from './previewSettle'
import {
  isFixedViewport,
  type BrowserTab,
  type BrowserTabState,
  type PreviewFailure,
  type PreviewSession,
  type ViewportSpec
} from '@shared/preview/preview'

/** Bounded wait for an agent-driven navigate/reload to finish loading (WS18-2). */
export const PREVIEW_NAV_TIMEOUT_MS = 15_000

/** Main-only state for one tab inside a Browser/Preview session (WS66-2 / BR3). */
export interface InternalBrowserTab {
  id: string
  url: string
  title: string
  faviconUrl?: string
  state: BrowserTabState
  lastFocusedAt: number
  viewportOverride: ViewportSpec | null
  /** Renderer-computed zoom-to-fit scale (0.1..1) for fixed emulated viewports; main-only. */
  viewportFitScale: number
  scrollY: number
  canGoBack: boolean
  canGoForward: boolean
  /** Live WebContentsView when `state` is `'active'` or `'warm'`; null when `'hibernated'`. */
  view: WebContentsView | null
  /** Bound CDP `'message'` listener attached to `view.webContents.debugger` while active. */
  cdpMessageListener: ((event: Electron.Event, method: string, params: unknown) => void) | null
  /** Bound CDP `'detach'` listener attached to `view.webContents.debugger` while active. */
  cdpDetachListener: ((event: Electron.Event, reason: string) => void) | null
}

export interface InternalPreviewSessionRecord {
  session: PreviewSession
  /**
   * Bumped by every dev-server start(). Callbacks from an earlier run (PTY
   * exit, URL detection, mount) compare against it and do nothing (D8).
   */
  runId: number
  /** The current dev-server run (PTY + detector + watchdog), or null. */
  run: DevServerRun<IPty> | null
  /** Recent `render-process-gone` times, for the reload cap (C8). */
  renderCrashes: number[]
  /**
   * Ordered Browser tabs hosted in this session (WS66-2 / BR3). Empty until the
   * first view mounts; cleared on stop().
   */
  tabs: InternalBrowserTab[]
  /** Id of the active tab in `tabs`, or null when no tab is mounted. */
  activeTabId: string | null
  /** Initial load URL for the session, used as the default URL for new tabs. */
  initialUrl: string | null
  /** Monotonic counter guarding rapid tab switches against out-of-order awaits. */
  tabSwitchSeq: number
  /**
   * The active tab's WebContentsView. Always mirrors `getActiveTab(record)?.view`.
   * Lazily created the first time the session reaches `ready` (URL detected).
   * Null until then, and after the active view has been torn down.
   */
  view: WebContentsView | null
  /**
   * Last bounds requested by the renderer. Cached so that a session created
   * before the canvas region has measured itself can still mount at the
   * correct size as soon as bounds arrive.
   */
  lastBounds: { x: number; y: number; width: number; height: number } | null
  /** Last visibility requested by the renderer. Defaults to true. */
  lastVisible: boolean
  /**
   * Interval handle for the automatic last-screenshot capture loop, set while
   * the session is in `ready` state and cleared on any transition out of it.
   * Null when no capture is active.
   */
  screenshotInterval: NodeJS.Timeout | null
  /**
   * Last known good frame (JPEG data URI) from the retention loop, kept across
   * crashes. Main-only: it never rides `session:changed`, which would clone
   * and ship the whole JPEG to the renderer on every capture.
   */
  retainedScreenshotDataUri: string | null
  /**
   * Guard against concurrent stop() calls. When true, a stop() is already
   * in-flight for this record — re-entrant calls return immediately. This
   * prevents double-teardown when both `mainWindow.on('close')` and
   * `app.on('before-quit')` fire in sequence, or when stop() is called
   * explicitly while a worktree-closing event races with app quit.
   */
  stopping: boolean
  /** Custom working directory from build config. Falls back to session.projectRoot. */
  customCwd: string | null
  /** Custom env vars from build config. Merged with process.env at spawn time. */
  customEnv: Record<string, string> | null
  /**
   * Electron session partition for `static` sessions (e.g. `artifact:<id>`).
   * Applied to the WebContentsView's webPreferences at mount time so the view
   * gets an isolated cookie / storage jar. Null for `dev-server` sessions,
   * which share the default session. Persists across restart()/wake() so the
   * view always remounts on the same partition.
   */
  partition: string | null
  /**
   * CDP event subscribers (onCdpEvent). Held on the record, not the view, so
   * they survive debugger re-attaches, tab switches and view remounts (WS18-10 D10).
   */
  cdpListeners: Set<(method: string, params: unknown) => void>
  /** Which consumer owns which CDP domain; re-enabled on every attach. */
  domainRefs: CdpDomainRefs
  /** Bumped on every debugger attach, including re-attaches and tab switches. */
  debuggerEpoch: number
  /**
   * Domain enables started by consumers while an attach is being armed; null
   * outside an arm. The mount awaits them so first-document events are
   * captured before `loadURL`.
   */
  pendingEnables: Promise<unknown>[] | null
  /** Why the session last failed (failSession), for the agent tools' errors. Cleared on start. */
  lastFailure: PreviewFailure | null
  /** Active tab's agent viewport emulation (kleron_preview_viewport); re-applied on attach. */
  viewportOverride: PreviewViewportOverride | null
}

/** `Emulation.setDeviceMetricsOverride` params an agent or toolbar set (WS18-13, BR4). */
export type PreviewViewportOverride = ViewportSpec

/**
 * Build CDP `Emulation.setDeviceMetricsOverride` params, omitting `scale` when
 * the combined fit/app zoom is ~1 so unscaled payloads stay minimal and compatible.
 */
export function buildDeviceMetricsOverrideParams(
  override: ViewportSpec,
  fitScale = 1,
  appZoom = 1
): Record<string, unknown> {
  const fixed = isFixedViewport(override)
  const params: Record<string, unknown> = {
    width: fixed ? Math.round(override.width) : 0,
    height: fixed ? Math.round(override.height) : 0,
    deviceScaleFactor: override.deviceScaleFactor,
    mobile: override.mobile
  }
  if (fixed) {
    const effectiveScale = Math.max(0.1, fitScale * appZoom)
    if (Math.abs(effectiveScale - 1) > 0.001) {
      params.scale = Number(effectiveScale.toFixed(4))
    }
  }
  return params
}

/** What navigate / reload report back to the agent tools. */
export interface PreviewLoadResult {
  url: string
  ready: boolean
  errored: boolean
  /** What ended the wait: a load, DOM quiet plus paint, a failed load, or the timeout. */
  settledBy: SettleOutcome['settledBy']
  title: string
}

/** Options for the shared settle behind navigate / reload / settle (WS18-13). */
export interface PreviewSettleOptions {
  timeoutMs?: number
  /** DOM-quiet window; see previewSettle. */
  quietMs?: number
  /** True while the page has requests in flight (readback's networkBusy). */
  busy?: () => boolean
}

/** Payload of `session:debugger-attached`. */
export interface DebuggerAttachedEvent {
  sessionId: string
  epoch: number
  /** True for the first attach of a newly mounted view (a fresh page context). */
  freshView: boolean
  /** Active tab id when attached to a tabbed Browser view. */
  tabId?: string
}

/**
 * What the lifecycle and view helpers call back into on the manager: its
 * EventEmitter, the `session:changed` clone, the shared failure path, and the
 * link-to-new-tab hook for `setWindowOpenHandler`.
 */
export interface PreviewSessionEvents {
  emit(event: string, payload: unknown): void
  emitChanged(session: PreviewSession): void
  failSession(record: InternalPreviewSessionRecord, failure: PreviewFailure): void
  openLinkInNewTab?: (
    sessionId: string,
    url: string,
    opts: { activate: boolean; disposition?: string }
  ) => void
}

/** Derive a concise tab label when the document hasn't reported a title yet. */
export function fallbackTabTitle(url: string): string {
  const trimmed = url.trim()
  if (!trimmed || trimmed === 'about:blank') return 'New Tab'
  try {
    const parsed = new URL(trimmed)
    const path = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : ''
    return parsed.host ? `${parsed.host}${path}` : trimmed
  } catch {
    // Non-standard or partial URL string; display it as-is.
    return trimmed
  }
}

/** Serializable snapshot of an internal tab safe to send over IPC. */
export function toBrowserTabSnapshot(tab: InternalBrowserTab): BrowserTab {
  return {
    id: tab.id,
    url: tab.url,
    title: tab.title,
    ...(tab.faviconUrl ? { faviconUrl: tab.faviconUrl } : {}),
    state: tab.state,
    lastFocusedAt: tab.lastFocusedAt,
    viewportOverride: tab.viewportOverride ? { ...tab.viewportOverride } : null,
    scrollY: tab.scrollY,
    canGoBack: tab.canGoBack,
    canGoForward: tab.canGoForward
  }
}

/** Return the session's active tab record, or null if none is set. */
export function getActiveTab(record: InternalPreviewSessionRecord): InternalBrowserTab | null {
  if (!record.activeTabId) return null
  return record.tabs.find((t) => t.id === record.activeTabId) ?? null
}

/**
 * Keep the session's active-tab mirrors (`record.view`, `record.viewportOverride`,
 * `record.session.tabs`, `record.session.activeTabId`, `record.session.url`) in sync.
 */
export function syncRecordFromTabs(record: InternalPreviewSessionRecord): void {
  const active = getActiveTab(record)
  record.session.tabs = record.tabs.map(toBrowserTabSnapshot)
  record.session.activeTabId = active?.id ?? null
  record.view = active?.view ?? null
  record.viewportOverride = active?.viewportOverride ?? null
  if (active?.url) {
    record.session.url = active.url
  }
}
