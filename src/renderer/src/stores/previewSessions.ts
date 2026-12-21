// =============================================================================
// Phase X — Preview Mode — Preview sessions store (renderer side)
// =============================================================================
// Thin Pinia store mirroring PreviewSessionManager state into the renderer.
// Tracks per-project ProjectSupport plus the list of live preview sessions
// pushed from main via the `preview:event` channel. The store does
// not own lifecycle decisions — it forwards them to the manager via IPC and
// re-renders when the manager echoes back changed sessions.
//
// **Not** `usePreviewStore` (that's WS-C / SelectedElement). This store is
// session bookkeeping only.
//
// Reference: WS-A — Preview Session Layer §Deliverables (previewSessions.ts).
// =============================================================================

import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { clampPreviewZoom, stepPreviewZoom } from '@shared/preview/preview'
import type {
  BrowserTab,
  CreateBrowserTabOptions,
  CreatePreviewSessionOptions,
  PreviewSession,
  ProjectSupport,
  ViewportSpec
} from '@shared/preview/preview'
import type { SessionNavigatedEvent } from '@shared/preview/types'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { usePreviewConfigStore } from './previewConfig'
import { useSettingsStore } from './settings'
import { notifyError } from '@renderer/utils/notifyError'

export const usePreviewSessionsStore = defineStore('previewSessions', () => {
  /** Active preview sessions, keyed by sessionId. */
  const sessions = ref<PreviewSession[]>([])
  /** Cached ProjectSupport for the currently-open project root. */
  const currentProjectSupport = ref<ProjectSupport | null>(null)
  /** The root the latest detectSupport call asked about; older replies are dropped. */
  let detectingRoot: string | null = null
  /** True while a detectSupport IPC call is in flight. */
  const isDetecting = ref(false)
  /** Set after subscribeEvents() runs once so HMR re-mounts don't double-subscribe. */
  const eventsSubscribed = ref(false)
  /** Most-recent failure message, surfaced to the BUILD UI as a toast / banner. */
  const lastFailure = ref<string | null>(null)
  /** Conversations currently holding a preview-control grant (WS18-2 indicator). */
  const agentControllingConversationIds = ref<Set<string>>(new Set())
  /** Per-session browser history availability driven by `session:navigated`. */
  const navStateBySessionId = ref<Record<string, { canGoBack: boolean; canGoForward: boolean }>>({})

  const hasAnySession = computed<boolean>(() => sessions.value.length > 0)

  /** True while any agent is driving the preview — powers the "agent is driving" banner. */
  const isAgentControlling = computed<boolean>(() => agentControllingConversationIds.value.size > 0)

  const sessionForProject = computed(() => {
    return (projectRoot: string): PreviewSession | null =>
      sessions.value.find((s) => s.projectRoot === projectRoot) ?? null
  })

  const navigationState = computed(() => {
    return (sessionId: string): { canGoBack: boolean; canGoForward: boolean } =>
      navStateBySessionId.value[sessionId] ?? { canGoBack: false, canGoForward: false }
  })

  function activeTabForSession(sessionId: string): BrowserTab | null {
    const session = sessions.value.find((s) => s.id === sessionId)
    if (!session || !session.activeTabId) return null
    return session.tabs.find((t) => t.id === session.activeTabId) ?? null
  }

  function clearNavState(sessionId: string): void {
    if (!(sessionId in navStateBySessionId.value)) return
    const next = { ...navStateBySessionId.value }
    delete next[sessionId]
    navStateBySessionId.value = next
  }

  /**
   * Install the lifecycle event listener exactly once. Called from App.vue
   * during boot. Idempotent — calling it again from a hot-reloaded module
   * is a no-op so we never stack push handlers.
   */
  function subscribeEvents(): void {
    if (eventsSubscribed.value) return
    eventsSubscribed.value = true
    window.api.onPreviewEvent((event) => {
      applyEvent(event.type, event.payload)
    })
    window.api.onPreviewAgentControl((payload) => {
      // Replace the Set so the computed re-evaluates (Set mutation isn't reactive).
      const next = new Set(agentControllingConversationIds.value)
      if (payload.active) next.add(payload.conversationId)
      else next.delete(payload.conversationId)
      agentControllingConversationIds.value = next
    })
    // Snapshot whatever sessions already exist in main (e.g. after a renderer
    // reload while main kept running) so the UI starts in a consistent state.
    window.api
      .previewList()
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
      if (
        session.status === 'stopped' ||
        session.status === 'crashed' ||
        session.status === 'sleeping'
      ) {
        clearNavState(session.id)
      }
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
      clearNavState(data.session.id)
      lastFailure.value = data.reason
    } else if (type === 'failed') {
      const data = payload as {
        session: PreviewSession
        failure: { reason: string; message: string }
      }
      upsertSession(data.session)
      clearNavState(data.session.id)
      lastFailure.value = data.failure.message
    }
  }

  /**
   * Apply a main-frame `session:navigated` update: sync the session's current
   * URL and its Back/Forward history availability without a duplicate
   * `session:changed` round-trip.
   */
  function applyNavigation(event: SessionNavigatedEvent): void {
    const prev = navStateBySessionId.value[event.sessionId]
    if (!prev || prev.canGoBack !== event.canGoBack || prev.canGoForward !== event.canGoForward) {
      navStateBySessionId.value = {
        ...navStateBySessionId.value,
        [event.sessionId]: {
          canGoBack: event.canGoBack,
          canGoForward: event.canGoForward
        }
      }
    }
    const idx = sessions.value.findIndex((s) => s.id === event.sessionId)
    if (idx === -1) return
    const current = sessions.value[idx]
    const targetTabId = event.tabId ?? current.activeTabId
    let tabsChanged = false
    const nextTabs = targetTabId
      ? current.tabs.map((tab) => {
          if (tab.id !== targetTabId) return tab
          const nextUrl = event.url || tab.url
          if (
            tab.url === nextUrl &&
            tab.canGoBack === event.canGoBack &&
            tab.canGoForward === event.canGoForward
          ) {
            return tab
          }
          tabsChanged = true
          return {
            ...tab,
            url: nextUrl,
            canGoBack: event.canGoBack,
            canGoForward: event.canGoForward
          }
        })
      : current.tabs
    const urlChanged = Boolean(event.url && current.url !== event.url)
    if (urlChanged || tabsChanged) {
      sessions.value[idx] = {
        ...current,
        url: event.url || current.url,
        tabs: nextTabs
      }
    }
  }

  function upsertSession(session: PreviewSession): void {
    const idx = sessions.value.findIndex((s) => s.id === session.id)
    if (idx === -1) sessions.value.push(session)
    else sessions.value[idx] = session
  }

  /**
   * Bring up the preview for `opts.projectRoot`: reuse the root's live session
   * when it runs the same command or manual URL (waking or restarting it as
   * needed), else replace it with a new one (WS18-8 C7). The panel, palette and
   * Kanban start all land here, so none of them can stack a second dev server
   * on a root.
   */
  async function createAndStart(opts: CreatePreviewSessionOptions): Promise<PreviewSession> {
    lastFailure.value = null
    const existing = opts.projectRoot ? sessionForProject.value(opts.projectRoot) : null
    if (existing && existing.kind === 'dev-server' && existing.status !== 'stopped') {
      if (
        existing.projectSupport.devCommand === (opts.devCommand ?? null) &&
        existing.staticUrl === (opts.staticUrl ?? null)
      ) {
        let session = existing
        if (existing.status === 'sleeping') session = await window.api.previewWake(existing.id)
        else if (existing.status === 'crashed') {
          session = await window.api.previewRestart(existing.id)
        } else if (existing.status === 'idle') session = await window.api.previewStart(existing.id)
        upsertSession(session)
        return session
      }
      await window.api.previewStop(existing.id)
    }
    // Deep-clone before sending across the contextBridge — Pinia / Vue
    // reactive proxies do not survive Electron's structured clone, which
    // surfaces as "An object could not be cloned" at the IPC boundary.
    const plainOpts = JSON.parse(JSON.stringify(opts)) as CreatePreviewSessionOptions
    const session = await window.api.previewCreate(plainOpts)
    upsertSession(session)
    const started = await window.api.previewStart(session.id)
    upsertSession(started)
    return started
  }

  /**
   * Create and start a session using the active build config from settings.
   * Reads the active build config from the preview config store, then
   * delegates to `createAndStart`.
   */
  async function createFromActiveConfig(
    projectRoot: string,
    worktreeId: string
  ): Promise<PreviewSession> {
    const configStore = usePreviewConfigStore()
    const config = configStore.activeConfigObj

    if (!config) {
      throw new Error('No preview build configs defined. Add one in Settings → Preview.')
    }

    return createAndStart({
      worktreeId,
      projectRoot,
      devCommand: config.command,
      cwd: config.cwd,
      env: config.env,
      zoomFactor: clampPreviewZoom(useSettingsStore().get('preview.defaultZoom') as number)
    })
  }

  /**
   * Attach the preview to a server that is already running at `url` (WS18-12
   * G1): a manual-URL session that spawns nothing. `url` should already be
   * normalized (normalizeManualPreviewUrl); main re-checks it.
   */
  async function attachToUrl(
    projectRoot: string,
    worktreeId: string,
    url: string
  ): Promise<PreviewSession> {
    return createAndStart({
      worktreeId,
      projectRoot,
      devCommand: null,
      staticUrl: url,
      zoomFactor: clampPreviewZoom(useSettingsStore().get('preview.defaultZoom') as number)
    })
  }

  async function stop(sessionId: string): Promise<void> {
    await window.api.previewStop(sessionId)
  }

  // ── In-panel Browser tabs (WS66-2 / BR3) ──────────────────────────────────

  async function createTab(sessionId: string, opts?: CreateBrowserTabOptions): Promise<BrowserTab> {
    const plainOpts = opts
      ? (JSON.parse(JSON.stringify(opts)) as CreateBrowserTabOptions)
      : undefined
    return window.api.previewCreateTab(sessionId, plainOpts)
  }

  async function switchTab(sessionId: string, tabId: string): Promise<BrowserTab> {
    return window.api.previewSwitchTab(sessionId, tabId)
  }

  async function closeTab(sessionId: string, tabId: string): Promise<void> {
    await window.api.previewCloseTab(sessionId, tabId)
  }

  async function reorderTab(
    sessionId: string,
    tabId: string,
    toIndex: number
  ): Promise<BrowserTab[]> {
    const idx = sessions.value.findIndex((s) => s.id === sessionId)
    const previousTabs = idx !== -1 ? [...sessions.value[idx].tabs] : null
    if (idx !== -1 && previousTabs) {
      const fromIndex = previousTabs.findIndex((t) => t.id === tabId)
      const clamped = Math.min(previousTabs.length - 1, Math.max(0, Math.round(toIndex)))
      if (fromIndex !== -1 && fromIndex !== clamped) {
        const nextTabs = [...previousTabs]
        const [moved] = nextTabs.splice(fromIndex, 1)
        nextTabs.splice(clamped, 0, moved)
        sessions.value[idx] = { ...sessions.value[idx], tabs: nextTabs }
      }
    }
    try {
      const serverTabs = await window.api.previewReorderTab(sessionId, tabId, toIndex)
      const latestIdx = sessions.value.findIndex((s) => s.id === sessionId)
      if (latestIdx !== -1 && serverTabs.length > 0) {
        sessions.value[latestIdx] = { ...sessions.value[latestIdx], tabs: serverTabs }
      }
      return serverTabs
    } catch (err) {
      const latestIdx = sessions.value.findIndex((s) => s.id === sessionId)
      if (latestIdx !== -1 && previousTabs) {
        sessions.value[latestIdx] = { ...sessions.value[latestIdx], tabs: previousTabs }
      }
      throw err
    }
  }

  // ── Zoom ──────────────────────────────────────────────────────────────────
  // Main owns the factor and echoes it back via `session:changed`; the local
  // upsert is only so the toolbar label doesn't wait a round-trip.

  function setZoom(sessionId: string, factor: number): void {
    const next = clampPreviewZoom(factor)
    const idx = sessions.value.findIndex((s) => s.id === sessionId)
    if (idx !== -1) sessions.value[idx] = { ...sessions.value[idx], zoomFactor: next }
    window.api.previewSetZoom(sessionId, next)
  }

  function stepZoom(sessionId: string, direction: 'in' | 'out'): void {
    const session = sessions.value.find((s) => s.id === sessionId)
    if (!session) return
    setZoom(sessionId, stepPreviewZoom(session.zoomFactor, direction))
  }

  // ── Responsive viewport & DPR (BR4) ───────────────────────────────────────

  function patchActiveTabViewport(sessionId: string, viewport: ViewportSpec | null): void {
    const idx = sessions.value.findIndex((s) => s.id === sessionId)
    if (idx === -1) return
    const session = sessions.value[idx]
    if (!session.activeTabId) return
    const nextTabs = session.tabs.map((tab) =>
      tab.id === session.activeTabId
        ? { ...tab, viewportOverride: viewport ? { ...viewport } : null }
        : tab
    )
    sessions.value[idx] = { ...session, tabs: nextTabs }
  }

  async function setViewport(
    sessionId: string,
    viewport: ViewportSpec | null,
    fitScale?: number
  ): Promise<ViewportSpec | null> {
    const session = sessions.value.find((s) => s.id === sessionId)
    const activeTab = session?.activeTabId
      ? session.tabs.find((t) => t.id === session.activeTabId)
      : null
    const previous = activeTab?.viewportOverride ? { ...activeTab.viewportOverride } : null
    const plainViewport = viewport ? { ...viewport } : null
    patchActiveTabViewport(sessionId, plainViewport)
    try {
      const applied = await window.api.previewSetViewport(sessionId, plainViewport, fitScale)
      patchActiveTabViewport(sessionId, applied)
      return applied
    } catch (err) {
      patchActiveTabViewport(sessionId, previous)
      notifyError({
        title: "Couldn't update Browser viewport",
        description: 'Make sure the Browser tab is loaded and try again.',
        error: err
      })
      return previous
    }
  }

  function setViewportFitScale(sessionId: string, scale: number): void {
    window.api.previewSetViewportScale(sessionId, scale)
  }

  /**
   * Restart an existing session in place — preserves the session id so the
   * BUILD tab strip and any UI keyed on the id stay put. Used by the
   * crashed-state Restart button to recover from a dev-server crash without
   * tearing down and re-creating the session record.
   */
  async function restart(sessionId: string): Promise<void> {
    lastFailure.value = null
    const session = await window.api.previewRestart(sessionId)
    upsertSession(session)
  }

  /**
   * Wake a `sleeping` session in place — same dev server, fresh view. Restart
   * would spawn a new server for no reason (WS18-9 G3).
   */
  async function wake(sessionId: string): Promise<void> {
    lastFailure.value = null
    const session = await window.api.previewWake(sessionId)
    upsertSession(session)
  }

  /**
   * Run support detection for a project root and cache the result. Idempotent
   * — subsequent calls overwrite the cache. Safe to call when projectRoot is
   * empty (clears the cache).
   */
  async function detectSupport(projectRoot: string | null | undefined): Promise<void> {
    detectingRoot = projectRoot ?? null
    if (!projectRoot) {
      currentProjectSupport.value = null
      return
    }
    isDetecting.value = true
    try {
      const support = await window.api.previewDetectSupport(projectRoot)
      // A folder switch mid-flight: a newer call owns the cache now.
      if (detectingRoot !== projectRoot) return
      currentProjectSupport.value = support
    } catch (err) {
      if (detectingRoot !== projectRoot) return
      // Detection should never throw — but if it does, surface a preview-only
      // descriptor with the error reason rather than silently failing.
      currentProjectSupport.value = {
        framework: 'unknown',
        previewable: 'unknown',
        reason: `Support detection failed: ${(err as Error).message}`,
        devCommand: null
      }
    } finally {
      isDetecting.value = false
    }
  }

  function clear(): void {
    sessions.value = []
    currentProjectSupport.value = null
    lastFailure.value = null
    agentControllingConversationIds.value = new Set()
    navStateBySessionId.value = {}
  }

  /** Revoke every live agent preview-control grant (from the "Stop" indicator). */
  async function revokeAgentControl(): Promise<void> {
    const ids = [...agentControllingConversationIds.value]
    // Clear locally for immediate feedback; main also broadcasts active:false.
    agentControllingConversationIds.value = new Set()
    const results = await Promise.allSettled(
      ids.map((id) => window.api.previewRevokeAgentControl(id))
    )
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
    if (failed) {
      notifyError({
        title: "Couldn't take preview control back from the agent",
        description: 'The agent may still drive the preview. Stop its turn, or try Stop again.',
        error: failed.reason
      })
    }
  }

  return {
    sessions,
    currentProjectSupport,
    isDetecting,
    eventsSubscribed,
    lastFailure,
    agentControllingConversationIds,
    hasAnySession,
    isAgentControlling,
    revokeAgentControl,
    sessionForProject,
    activeTabForSession,
    navigationState,
    subscribeEvents,
    applyEvent,
    applyNavigation,
    upsertSession,
    createAndStart,
    createFromActiveConfig,
    attachToUrl,
    stop,
    createTab,
    switchTab,
    closeTab,
    reorderTab,
    restart,
    wake,
    setZoom,
    stepZoom,
    setViewport,
    setViewportFitScale,
    detectSupport,
    clear
  }
})

// `sessions` mirrors every session main runs, and a hidden space's preview
// keeps running (H2), so a switch keeps them. Only the shown space's detection
// result and failure are reset. Main stops a closed space's dev servers, and
// their `stopped` events drop them here.
const lifecycle = useProjectLifecycle()
lifecycle.onSpaceLeave(() => {
  const store = usePreviewSessionsStore()
  store.currentProjectSupport = null
  store.lastFailure = null
})
