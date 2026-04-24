// =============================================================================
// Phase X — Builder Mode — shared preview-session types
// =============================================================================
// Imported by main, preload, and renderer. Source of truth for the
// PreviewSession shape and the lifecycle status state machine.
//
// Reference: WS-A — Preview Session Layer §Architecture.
// =============================================================================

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
 * Capability descriptor for a project — drives which Builder Mode features
 * light up. Resolved 2026-04-09 (OQ#2): capability-based, not gate-based.
 * Run is never blocked by mode; mode controls feature exposure.
 */
export type ProjectMode =
  | 'full' // Vite + supported framework adapter — full Builder Mode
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

export interface ProjectSupport {
  mode: ProjectMode
  framework: ProjectFramework
  bundler: ProjectBundler
  /** Human-readable explanation, e.g. "Vite + Vue 3 detected". */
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
  worktreeId: string
  projectRoot: string

  // Project capability
  projectSupport: ProjectSupport

  // Runtime state
  status: PreviewStatus
  devServerPtyId: string | null
  url: string | null
  debuggerAttached: boolean

  // Last known good snapshot, retained across crashes
  lastScreenshotDataUri: string | null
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
  | 'spawn-error' // pty.spawn threw
  | 'mount-error' // WebContentsView mount, loadURL, or debugger.attach failed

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
  worktreeId: string
  projectRoot: string
  /** When null, devCommand must be supplied later or start() will fail with `no-dev-command`. */
  devCommand: string | null
  /** Optional pre-computed support descriptor. Defaults to a permissive preview-only descriptor. */
  projectSupport?: ProjectSupport
  /** Override working directory for the dev server PTY. Defaults to projectRoot. */
  cwd?: string
  /** Additional environment variables merged with process.env for the dev server PTY. */
  env?: Record<string, string>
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
