// =============================================================================
// Phase X — Builder Mode — Preview sessions store (renderer side)
// =============================================================================
// Thin Pinia store mirroring PreviewSessionManager state into the renderer.
// Tracks per-project ProjectSupport plus the list of live preview sessions
// pushed from main via the `builder:preview:event` channel. The store does
// not own lifecycle decisions — it forwards them to the manager via IPC and
// re-renders when the manager echoes back changed sessions.
//
// **Not** `useBuilderStore` (that's WS-C / SelectedElement). This store is
// session bookkeeping only.
//
// Reference: WS-A — Preview Session Layer §Deliverables (previewSessions.ts).
// =============================================================================

import { defineStore } from 'pinia'
import type {
  CreatePreviewSessionOptions,
  PreviewSession,
  ProjectSupport
} from '@shared/builder/preview'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { useSettingsStore } from './settings'

interface State {
  /** Active preview sessions, keyed by sessionId. */
  sessions: PreviewSession[]
  /** Cached ProjectSupport for the currently-open project root. */
  currentProjectSupport: ProjectSupport | null
  /** True while a detectSupport IPC call is in flight. */
  isDetecting: boolean
  /** Set after subscribeEvents() runs once so HMR re-mounts don't double-subscribe. */
  eventsSubscribed: boolean
  /** Most-recent failure message, surfaced to the BUILD UI as a toast / banner. */
  lastFailure: string | null
}

export const usePreviewSessionsStore = defineStore('previewSessions', {
  state: (): State => ({
    sessions: [],
    currentProjectSupport: null,
    isDetecting: false,
    eventsSubscribed: false,
    lastFailure: null
  }),
  getters: {
    hasAnySession(state): boolean {
      return state.sessions.length > 0
    },
    sessionForProject(state) {
      return (projectRoot: string): PreviewSession | null =>
        state.sessions.find((s) => s.projectRoot === projectRoot) ?? null
    }
  },
  actions: {
    /**
     * Install the lifecycle event listener exactly once. Called from App.vue
     * during boot. Idempotent — calling it again from a hot-reloaded module
     * is a no-op so we never stack push handlers.
     */
    subscribeEvents(): void {
      if (this.eventsSubscribed) return
      this.eventsSubscribed = true
      window.api.onBuilderPreviewEvent((event) => {
        this.applyEvent(event.type, event.payload)
      })
      // Snapshot whatever sessions already exist in main (e.g. after a renderer
      // reload while main kept running) so the UI starts in a consistent state.
      window.api
        .builderPreviewList()
        .then((list) => {
          this.sessions = list
        })
        .catch(() => {
          // Initial snapshot is best-effort.
        })
    },

    /**
     * Reducer for events pushed from the manager. Kept side-effect-free other
     * than mutating store state so the renderer can be reasoned about as the
     * pure mirror of main.
     */
    applyEvent(type: string, payload: unknown): void {
      if (type === 'changed') {
        const session = payload as PreviewSession
        this.upsertSession(session)
        // Drop sessions that have transitioned to `stopped` so the BUILD tab
        // strip's "no active sessions" empty state can render correctly.
        if (session.status === 'stopped') {
          this.sessions = this.sessions.filter((s) => s.id !== session.id)
        }
      } else if (type === 'url-detected') {
        const data = payload as { session: PreviewSession; url: string }
        this.upsertSession(data.session)
      } else if (type === 'crashed') {
        const data = payload as { session: PreviewSession; reason: string }
        this.upsertSession(data.session)
        this.lastFailure = data.reason
      } else if (type === 'failed') {
        const data = payload as {
          session: PreviewSession
          failure: { reason: string; message: string }
        }
        this.upsertSession(data.session)
        this.lastFailure = data.failure.message
      }
    },

    upsertSession(session: PreviewSession): void {
      const idx = this.sessions.findIndex((s) => s.id === session.id)
      if (idx === -1) this.sessions.push(session)
      else this.sessions[idx] = session
    },

    /** Create + start a new preview session for the given project root. */
    async createAndStart(opts: CreatePreviewSessionOptions): Promise<PreviewSession> {
      this.lastFailure = null
      // Deep-clone before sending across the contextBridge — Pinia / Vue
      // reactive proxies do not survive Electron's structured clone, which
      // surfaces as "An object could not be cloned" at the IPC boundary.
      const plainOpts = JSON.parse(JSON.stringify(opts)) as CreatePreviewSessionOptions
      const session = await window.api.builderPreviewCreate(plainOpts)
      this.upsertSession(session)
      const started = await window.api.builderPreviewStart(session.id)
      this.upsertSession(started)
      return started
    },

    /**
     * Create and start a session using the active build config from settings.
     * Reads `preview.configs` and `preview.activeConfig` to resolve the dev
     * command, optional cwd, and env, then delegates to `createAndStart`.
     */
    async createFromActiveConfig(projectRoot: string, worktreeId: string): Promise<PreviewSession> {
      const settings = useSettingsStore()
      const configs = settings.get('preview.configs')
      const activeConfigName = settings.get('preview.activeConfig')
      const config = configs.find((c) => c.name === activeConfigName) ?? configs[0]

      if (!config) {
        throw new Error('No preview build configs defined. Add one in Settings → Preview.')
      }

      return this.createAndStart({
        worktreeId,
        projectRoot,
        devCommand: config.command,
        cwd: config.cwd,
        env: config.env
      })
    },

    async stop(sessionId: string): Promise<void> {
      await window.api.builderPreviewStop(sessionId)
    },
    /**
     * Restart an existing session in place — preserves the session id so the
     * BUILD tab strip and any UI keyed on the id stay put. Used by the
     * crashed-state Restart button to recover from a dev-server crash without
     * tearing down and re-creating the session record.
     */
    async restart(sessionId: string): Promise<void> {
      this.lastFailure = null
      const session = await window.api.builderPreviewRestart(sessionId)
      this.upsertSession(session)
    },
    /**
     * Run support detection for a project root and cache the result. Idempotent
     * — subsequent calls overwrite the cache. Safe to call when projectRoot is
     * empty (clears the cache).
     */
    async detectSupport(projectRoot: string | null | undefined): Promise<void> {
      if (!projectRoot) {
        this.currentProjectSupport = null
        return
      }
      this.isDetecting = true
      try {
        this.currentProjectSupport = await window.api.builderPreviewDetectSupport(projectRoot)
      } catch (err) {
        // Detection should never throw — but if it does, surface a preview-only
        // descriptor with the error reason rather than silently failing.
        this.currentProjectSupport = {
          mode: 'preview-only',
          framework: 'unknown',
          bundler: 'unknown',
          reason: `Support detection failed: ${(err as Error).message}`,
          devCommand: null,
          capabilities: {
            picker: false,
            liveEdit: false,
            insights: true,
            playwrightSuite: true,
            playwrightLiveAssertion: true,
            detachedDevtools: true
          },
          tailwindPresent: false
        }
      } finally {
        this.isDetecting = false
      }
    },
    clear(): void {
      this.sessions = []
      this.currentProjectSupport = null
      this.lastFailure = null
    }
  }
})

// Register project lifecycle cleanup
const lifecycle = useProjectLifecycle()
lifecycle.onProjectClose(() => {
  const store = usePreviewSessionsStore()
  store.clear()
})
