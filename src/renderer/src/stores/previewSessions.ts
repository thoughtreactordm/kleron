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
import { ref, computed } from 'vue'
import type {
  CreatePreviewSessionOptions,
  PreviewSession,
  ProjectSupport
} from '@shared/builder/preview'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { useSettingsStore } from './settings'

export const usePreviewSessionsStore = defineStore('previewSessions', () => {
  /** Active preview sessions, keyed by sessionId. */
  const sessions = ref<PreviewSession[]>([])
  /** Cached ProjectSupport for the currently-open project root. */
  const currentProjectSupport = ref<ProjectSupport | null>(null)
  /** True while a detectSupport IPC call is in flight. */
  const isDetecting = ref(false)
  /** Set after subscribeEvents() runs once so HMR re-mounts don't double-subscribe. */
  const eventsSubscribed = ref(false)
  /** Most-recent failure message, surfaced to the BUILD UI as a toast / banner. */
  const lastFailure = ref<string | null>(null)

  const hasAnySession = computed<boolean>(() => sessions.value.length > 0)

  const sessionForProject = computed(() => {
    return (projectRoot: string): PreviewSession | null =>
      sessions.value.find((s) => s.projectRoot === projectRoot) ?? null
  })

  /**
   * Install the lifecycle event listener exactly once. Called from App.vue
   * during boot. Idempotent — calling it again from a hot-reloaded module
   * is a no-op so we never stack push handlers.
   */
  function subscribeEvents(): void {
    if (eventsSubscribed.value) return
    eventsSubscribed.value = true
    window.api.onBuilderPreviewEvent((event) => {
      applyEvent(event.type, event.payload)
    })
    // Snapshot whatever sessions already exist in main (e.g. after a renderer
    // reload while main kept running) so the UI starts in a consistent state.
    window.api
      .builderPreviewList()
      .then((list) => {
        sessions.value = list
      })
      .catch(() => {
        // Initial snapshot is best-effort.
      })
  }

  /**
   * Reducer for events pushed from the manager. Kept side-effect-free other
   * than mutating store state so the renderer can be reasoned about as the
   * pure mirror of main.
   */
  function applyEvent(type: string, payload: unknown): void {
    if (type === 'changed') {
      const session = payload as PreviewSession
      upsertSession(session)
      // Drop sessions that have transitioned to `stopped` so the BUILD tab
      // strip's "no active sessions" empty state can render correctly.
      if (session.status === 'stopped') {
        sessions.value = sessions.value.filter((s) => s.id !== session.id)
      }
    } else if (type === 'url-detected') {
      const data = payload as { session: PreviewSession; url: string }
      upsertSession(data.session)
    } else if (type === 'crashed') {
      const data = payload as { session: PreviewSession; reason: string }
      upsertSession(data.session)
      lastFailure.value = data.reason
    } else if (type === 'failed') {
      const data = payload as {
        session: PreviewSession
        failure: { reason: string; message: string }
      }
      upsertSession(data.session)
      lastFailure.value = data.failure.message
    }
  }

  function upsertSession(session: PreviewSession): void {
    const idx = sessions.value.findIndex((s) => s.id === session.id)
    if (idx === -1) sessions.value.push(session)
    else sessions.value[idx] = session
  }

  /** Create + start a new preview session for the given project root. */
  async function createAndStart(opts: CreatePreviewSessionOptions): Promise<PreviewSession> {
    lastFailure.value = null
    // Deep-clone before sending across the contextBridge — Pinia / Vue
    // reactive proxies do not survive Electron's structured clone, which
    // surfaces as "An object could not be cloned" at the IPC boundary.
    const plainOpts = JSON.parse(JSON.stringify(opts)) as CreatePreviewSessionOptions
    const session = await window.api.builderPreviewCreate(plainOpts)
    upsertSession(session)
    const started = await window.api.builderPreviewStart(session.id)
    upsertSession(started)
    return started
  }

  /**
   * Create and start a session using the active build config from settings.
   * Reads `preview.configs` and `preview.activeConfig` to resolve the dev
   * command, optional cwd, and env, then delegates to `createAndStart`.
   */
  async function createFromActiveConfig(
    projectRoot: string,
    worktreeId: string
  ): Promise<PreviewSession> {
    const settings = useSettingsStore()
    const configs = settings.get('preview.configs')
    const activeConfigName = settings.get('preview.activeConfig')
    const config = configs.find((c) => c.name === activeConfigName) ?? configs[0]

    if (!config) {
      throw new Error('No preview build configs defined. Add one in Settings → Preview.')
    }

    return createAndStart({
      worktreeId,
      projectRoot,
      devCommand: config.command,
      cwd: config.cwd,
      env: config.env
    })
  }

  async function stop(sessionId: string): Promise<void> {
    await window.api.builderPreviewStop(sessionId)
  }

  /**
   * Restart an existing session in place — preserves the session id so the
   * BUILD tab strip and any UI keyed on the id stay put. Used by the
   * crashed-state Restart button to recover from a dev-server crash without
   * tearing down and re-creating the session record.
   */
  async function restart(sessionId: string): Promise<void> {
    lastFailure.value = null
    const session = await window.api.builderPreviewRestart(sessionId)
    upsertSession(session)
  }

  /**
   * Run support detection for a project root and cache the result. Idempotent
   * — subsequent calls overwrite the cache. Safe to call when projectRoot is
   * empty (clears the cache).
   */
  async function detectSupport(projectRoot: string | null | undefined): Promise<void> {
    if (!projectRoot) {
      currentProjectSupport.value = null
      return
    }
    isDetecting.value = true
    try {
      currentProjectSupport.value = await window.api.builderPreviewDetectSupport(projectRoot)
    } catch (err) {
      // Detection should never throw — but if it does, surface a preview-only
      // descriptor with the error reason rather than silently failing.
      currentProjectSupport.value = {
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
      isDetecting.value = false
    }
  }

  function clear(): void {
    sessions.value = []
    currentProjectSupport.value = null
    lastFailure.value = null
  }

  return {
    sessions,
    currentProjectSupport,
    isDetecting,
    eventsSubscribed,
    lastFailure,
    hasAnySession,
    sessionForProject,
    subscribeEvents,
    applyEvent,
    upsertSession,
    createAndStart,
    createFromActiveConfig,
    stop,
    restart,
    detectSupport,
    clear
  }
})

// Register project lifecycle cleanup
const lifecycle = useProjectLifecycle()
lifecycle.onProjectClose(() => {
  const store = usePreviewSessionsStore()
  store.clear()
})
