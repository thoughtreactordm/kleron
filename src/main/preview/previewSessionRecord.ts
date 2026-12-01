// The per-session state PreviewSessionManager and its helpers share
// (PreviewServerLifecycle, PreviewViewHost, previewRetention), plus the
// public payload types the manager re-exports.

import type { IPty } from 'node-pty'
import type { WebContentsView } from 'electron'
import type { DevServerRun } from './devServerRun'
import type { CdpDomainRefs } from './cdpDomains'
import type { SettleOutcome } from './previewSettle'
import type { PreviewSession, PreviewFailure } from '@shared/preview/preview'

/** Bounded wait for an agent-driven navigate/reload to finish loading (WS18-2). */
export const PREVIEW_NAV_TIMEOUT_MS = 15_000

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
   * The WebContentsView hosting the user's dev server. Lazily created the
   * first time the session reaches `ready` (URL detected). Null until then,
   * and after the view has been torn down.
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
   * they survive debugger re-attaches and view remounts (WS18-10 D10).
   */
  cdpListeners: Set<(method: string, params: unknown) => void>
  /** Which consumer owns which CDP domain; re-enabled on every attach. */
  domainRefs: CdpDomainRefs
  /** Bumped on every debugger attach, including re-attaches. */
  debuggerEpoch: number
  /**
   * Domain enables started by consumers while an attach is being armed; null
   * outside an arm. The mount awaits them so first-document events are
   * captured before `loadURL`.
   */
  pendingEnables: Promise<unknown>[] | null
  /** Why the session last failed (failSession), for the agent tools' errors. Cleared on start. */
  lastFailure: PreviewFailure | null
  /** Agent viewport emulation (kleron_preview_viewport); re-applied on every attach. */
  viewportOverride: PreviewViewportOverride | null
}

/** `Emulation.setDeviceMetricsOverride` params an agent set (WS18-13). */
export interface PreviewViewportOverride {
  width: number
  height: number
  deviceScaleFactor: number
  mobile: boolean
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
}

/**
 * What the lifecycle and view helpers call back into on the manager: its
 * EventEmitter, the `session:changed` clone, and the shared failure path.
 */
export interface PreviewSessionEvents {
  emit(event: string, payload: unknown): void
  emitChanged(session: PreviewSession): void
  failSession(record: InternalPreviewSessionRecord, failure: PreviewFailure): void
}
