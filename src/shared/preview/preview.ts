// =============================================================================
// Phase X — Preview Mode — shared preview-session types
// =============================================================================
// Imported by main, preload, and renderer. Source of truth for the
// PreviewSession shape and the lifecycle status state machine.
//
// Reference: WS-A — Preview Session Layer §Architecture.
// =============================================================================

/**
 * What a preview session is pointed at.
 *
 * - `dev-server` — the original mode: a PTY runs the project's dev command and
 *   the session mounts once a localhost URL is detected. Keyed to a worktree /
 *   projectRoot. With a `staticUrl` and no command it is a manual-URL session
 *   (WS18-12 G1): it attaches to a server the user already runs and spawns
 *   nothing, but stays the project's preview for the panel and agent tools.
 * - `static` — no server. The session mounts a `WebContentsView` directly at a
 *   pre-known URL (e.g. an artifact served over `kleron-artifact://`), on an
 *   optional isolated partition. There is no PTY, no dev command, and no URL
 *   detection. Introduced by WS14-4 so artifacts can reuse the same
 *   WebContentsView + CDP machinery for screenshots (WS14-9).
 */
export type PreviewSessionKind = 'dev-server' | 'static'

/**
 * Lifecycle states for a preview session. Transitions are owned by
 * PreviewSessionManager. Downstream consumers should treat unknown states as
 * "not ready".
 */
export type PreviewStatus =
  | 'idle' // created but not yet started
  | 'starting' // dev server PTY spawned, awaiting URL detection
  | 'ready' // URL detected, view mounted (when mount lands), debugger attached
  | 'sleeping' // paused to stay under the concurrent-session cap
  | 'crashed' // dev server exited unexpectedly; last screenshot retained
  | 'stopped' // cleanly torn down by the user

/**
 * Capability descriptor for a project — drives which Preview Mode features
 * light up. Resolved 2026-04-09 (OQ#2): capability-based, not gate-based.
 * Run is never blocked by mode; mode controls feature exposure.
 */
export type ProjectMode =
  | 'full' // Vite + supported framework adapter — full Preview Mode
  | 'beta' // Vite + adapter that exists but isn't validated end-to-end
  | 'preview-only' // Runnable dev server but no source-mapping support

export interface ProjectCapabilities {
  picker: boolean
  liveEdit: boolean
  insights: boolean
  playwrightSuite: boolean
  playwrightLiveAssertion: boolean
  detachedDevtools: boolean
}

export type ProjectFramework =
  | 'vue-vite'
  | 'astro'
  | 'react-vite'
  | 'next'
  | 'nuxt'
  | 'svelte-kit'
  | 'static-html'
  | 'node-server'
  | 'unknown'

export type ProjectBundler = 'vite' | 'webpack' | 'rspack' | 'turbopack' | 'none' | 'unknown'

/**
 * Whether a folder has anything the preview can render (WS18-6, spec D1).
 * - `web`     — a recognised web framework or bundler with a dev command
 * - `unknown` — a dev/start/serve script, but no web signal
 * - `native`  — Electron or Tauri: the dev command opens a native window
 * - `none`    — no command at all
 * Native wins over web. Agents may only start `web` folders or folders with a
 * user-saved preview config (D2).
 */
export type PreviewableKind = 'web' | 'unknown' | 'native' | 'none'

export interface ProjectSupport {
  mode: ProjectMode
  framework: ProjectFramework
  bundler: ProjectBundler
  previewable: PreviewableKind
  /** Human-readable explanation, e.g. "Vite + Vue 3 detected". Explains `previewable` when it is not `web`. */
  reason: string
  /** Auto-detected dev command, or null if user must paste a URL. */
  devCommand: string | null
  capabilities: ProjectCapabilities
  /** Detected via tailwind.config.*, package.json deps, or @tailwind directives. */
  tailwindPresent: boolean
}

/**
 * The unit of state owned by PreviewSessionManager. One per worktree-with-an-active-preview.
 *
 * Deliberately thin: enough for the BUILD shell to render tab strip + states,
 * and for downstream workstreams (WS-C selection, WS-D edit) to know "is the
 * debugger attached yet?" before trying to use it.
 */
export interface PreviewSession {
  // Identity
  id: string
  /** What the session is pointed at. Defaults to `dev-server` for back-compat. */
  kind: PreviewSessionKind
  /** Null for `static` sessions, which are not tied to a worktree. */
  worktreeId: string | null
  /** Null for `static` sessions, which have no project on disk. */
  projectRoot: string | null

  // Project capability
  projectSupport: ProjectSupport

  // Runtime state
  status: PreviewStatus
  devServerPtyId: string | null
  /**
   * The URL the view is (or will be) mounted at. For `dev-server` this is
   * populated on localhost detection; for `static` it mirrors `staticUrl` and
   * is set the moment the view mounts.
   */
  url: string | null
  /**
   * The persistent load target of a session with no dev server: a `static`
   * session, or a manual-URL `dev-server` session. Unlike `url` (which stop()
   * clears), this survives teardown so restart()/wake() can remount. Null for
   * a dev-server session that runs a command.
   */
  staticUrl: string | null
  debuggerAttached: boolean
  /**
   * Page zoom applied to the embedded view (1 = 100%). Owned by main so it
   * survives navigation / HMR reloads — Chromium would otherwise fall back to
   * its per-origin persisted zoom, which leaks between sessions on the same
   * host and has no reset affordance. See PreviewSessionManager.setZoom.
   */
  zoomFactor: number

  // The last known good frame is retained main-side only (it is too large to
  // ride every session:changed); see PreviewSessionManager.getRetainedScreenshot.
  lastErrorLog: string | null

  // Telemetry
  lastActiveAt: number
  createdAt: number
}

/**
 * Reason a session entered the `crashed` state, or why a `start` failed.
 * Surfaced to the renderer so the BUILD shell can render the right empty/error UI.
 */
export type PreviewFailureReason =
  | 'url-not-detected' // PTY ran but no localhost URL appeared in time
  | 'dev-server-exited' // PTY exited before URL detection
  | 'no-dev-command' // No devCommand resolved for the project
  | 'no-static-url' // kind:'static' session created without a staticUrl
  | 'spawn-error' // pty.spawn threw
  | 'mount-error' // WebContentsView mount, loadURL, or debugger.attach failed
  | 'page-crashed' // the page's renderer kept crashing (reload cap reached)
  | 'port-in-use' // the dev server reported its port is already taken
  | 'server-unreachable' // the server refused the connection (manual URL down, or died after ready)

export interface PreviewFailure {
  reason: PreviewFailureReason
  message: string
  ptyTail?: string // last ~2KB of PTY output, for the "paste URL manually" UX
}

/**
 * Options accepted by PreviewSessionManager.create. The spec interface in
 * WS-A §Architecture takes only `worktreeId`; we extend it here so the
 * skeleton can land before the supported-project detection card is merged.
 * The auto-detection card will populate these from a worktree-lookup function.
 */
export interface CreatePreviewSessionOptions {
  /**
   * Session mode. Defaults to `dev-server` when omitted so existing callers
   * keep working unchanged. `static` skips the PTY / dev-command / URL-detection
   * path entirely and mounts `staticUrl` directly.
   */
  kind?: PreviewSessionKind
  /** Required for `dev-server`; ignored for `static`. */
  worktreeId?: string
  /** Required for `dev-server`; ignored for `static`. */
  projectRoot?: string
  /** When null, devCommand must be supplied later or start() will fail with `no-dev-command`. `dev-server` only. */
  devCommand?: string | null
  /** Optional pre-computed support descriptor. Defaults to a permissive preview-only descriptor. */
  projectSupport?: ProjectSupport
  /** Override working directory for the dev server PTY. Defaults to projectRoot. `dev-server` only. */
  cwd?: string
  /** Additional environment variables merged with process.env for the dev server PTY. `dev-server` only. */
  env?: Record<string, string>
  /**
   * Required for `kind: 'static'` — the URL the WebContentsView loads (e.g.
   * `kleron-artifact://<id>/latest`). start() fails with `no-static-url` if this
   * is missing on a static session.
   *
   * On a `dev-server` session it makes a manual-URL session: no command is
   * run, the view loads this http(s) URL directly (see normalizeManualPreviewUrl).
   * User-entered only — agents never supply it.
   */
  staticUrl?: string
  /**
   * Optional Electron session partition string for `static` sessions (e.g.
   * `artifact:<id>`). Isolates cookies / storage from the app. The caller is
   * responsible for registering any custom protocol handlers and network policy
   * on `session.fromPartition(partition)` BEFORE start() is called — the manager
   * only wires the partition into the WebContentsView.
   */
  partition?: string
  /**
   * Initial page zoom for the embedded view (1 = 100%). Clamped to
   * [PREVIEW_ZOOM_MIN, PREVIEW_ZOOM_MAX]; defaults to 1. The renderer passes
   * the `preview.defaultZoom` setting here.
   */
  zoomFactor?: number
}

/**
 * Normalize a user-typed preview URL: trim, default the scheme to http://, and
 * accept only http(s) with a host. Returns null for anything else. Shared so
 * the panel validates as you type and main re-checks before loading.
 */
export function normalizeManualPreviewUrl(input: string): string | null {
  const trimmed = input.trim()
  if (!trimmed) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`
  try {
    const url = new URL(withScheme)
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname) return null
    return url.toString()
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Preview zoom — pure helpers shared by main (apply), renderer (UI) and the
// keyboard paths on both sides so every entry point steps the same ladder.
// ---------------------------------------------------------------------------

export const PREVIEW_ZOOM_MIN = 0.25
export const PREVIEW_ZOOM_MAX = 5

/** Chrome's zoom ladder — what users expect Ctrl+= / Ctrl+- to step through. */
export const PREVIEW_ZOOM_LADDER: readonly number[] = [
  0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5
]

/** Subset offered as one-click presets in the preview toolbar and settings. */
export const PREVIEW_ZOOM_PRESETS: readonly number[] = [0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2]

export function clampPreviewZoom(factor: number): number {
  if (!Number.isFinite(factor)) return 1
  return Math.min(PREVIEW_ZOOM_MAX, Math.max(PREVIEW_ZOOM_MIN, factor))
}

/** Next ladder stop above / below `current`; clamps at the ladder ends. */
export function stepPreviewZoom(current: number, direction: 'in' | 'out'): number {
  const eps = 0.001
  if (direction === 'in') {
    const next = PREVIEW_ZOOM_LADDER.find((z) => z > current + eps)
    return next ?? PREVIEW_ZOOM_MAX
  }
  const lower = PREVIEW_ZOOM_LADDER.filter((z) => z < current - eps)
  return lower.length > 0 ? lower[lower.length - 1] : PREVIEW_ZOOM_MIN
}

export function formatPreviewZoom(factor: number): string {
  return `${Math.round(factor * 100)}%`
}

/**
 * HMR signal emitted by WS-A's Vite websocket tap, normalized into this
 * contract and forwarded to WS-D via PreviewSessionManager.onHmrSignal().
 *
 * Source: OQ-3 resolved 2026-04-09 — Vite HMR websocket tap, no log scraping.
 * Lives in preview.ts because it is the WS-A ↔ WS-D cross-workstream contract.
 */
export type HmrSignal =
  | { kind: 'hmr-start'; updatedFiles: string[] }
  | { kind: 'hmr-success'; durationMs: number; updatedFiles: string[] }
  | { kind: 'hmr-error'; message: string }
  | { kind: 'compile-error'; message: string; file: string; line?: number; column?: number }

/**
 * Event payloads emitted by PreviewSessionManager. Intentionally serializable
 * so they can ride the IPC bus to the renderer without transformation.
 */
export interface PreviewSessionEvents {
  'session:changed': PreviewSession
  'session:url-detected': { session: PreviewSession; url: string }
  'session:crashed': { session: PreviewSession; reason: string }
  'session:failed': { session: PreviewSession; failure: PreviewFailure }
  /** Emitted by WS-A's Vite HMR websocket tap; consumed by WS-D's hmrWatcher. */
  'session:hmr-signal': { sessionId: string; signal: HmrSignal }
}
