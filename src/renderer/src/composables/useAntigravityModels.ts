// ---------------------------------------------------------------------------
// useAntigravityModels — renderer seam for the Antigravity Cascade catalog
// ---------------------------------------------------------------------------
//
// Lists models discovered live off the local Antigravity language server (no
// API key — auth rides the user's existing Antigravity IDE login). Falls back
// to a small seed list when discovery fails; `health` explains why.
//
// Everything here sits behind the `antigravity.enabled` opt-in (WS40-2): while
// it's off the catalog is empty, `installed` is false, and nothing asks main
// to probe, spawn or discover the language server.

import { computed, effectScope, ref, watch, type ComputedRef } from 'vue'
import type { AntigravityModelVendor } from '@shared/antigravityCatalog'
import { useSettingsStore } from '@renderer/stores/settings'
import { openSettingsAt } from '@renderer/composables/openSettingsAt'
import { notifyError } from '@renderer/utils/notifyError'

export type { AntigravityModelVendor }

export interface AntigravityModelInfo {
  key: string
  displayName: string
  vendor?: AntigravityModelVendor
}

export interface AntigravityCatalogHealth {
  state: 'ok' | 'degraded'
  reason?:
    | 'disabled'
    | 'version-gated'
    | 'not-installed'
    | 'not-signed-in'
    | 'not-running'
    | 'seed-fallback'
  detail?: string
  retryable?: boolean
}

const models = ref<AntigravityModelInfo[]>([])
const health = ref<AntigravityCatalogHealth>({ state: 'ok' })
const loading = ref(false)
/**
 * Whether Antigravity is installed, known before discovery ever runs, so a
 * picker can reserve its brand slot on first paint instead of snapping one in
 * once the (lazy) catalog lands.
 */
const installed = ref(false)

let inFlight: Promise<void> | null = null
let installProbe: Promise<void> | null = null

/**
 * The `antigravity.enabled` opt-in. Read through the store on every call, not
 * a module-level computed, which would pin the first Pinia's store.
 */
function isEnabled(): boolean {
  return useSettingsStore().get('antigravity.enabled') === true
}

/** Drop everything learned while the opt-in was on. */
function resetCatalog(): void {
  models.value = []
  health.value = { state: 'ok' }
  installed.value = false
  installProbe = null
}

// Detached so a watcher first set up inside a component outlives its unmount.
let optInWatched = false
function watchOptIn(): void {
  if (optInWatched) return
  optInWatched = true
  effectScope(true).run(() => {
    watch(isEnabled, (on) => {
      resetCatalog()
      if (on) void checkInstalled()
    })
  })
}

/** Boot-time install probe — a filesystem check in main, never a server spawn. */
function checkInstalled(): Promise<void> {
  watchOptIn()
  if (!isEnabled()) return Promise.resolve()
  installProbe ??= (async () => {
    try {
      installed.value = await window.api.antigravityIsInstalled()
    } catch {
      installed.value = false
    }
  })()
  return installProbe
}

/**
 * Whether the cached catalog can be trusted without re-fetching. A successful
 * discovery always qualifies. A degraded one only qualifies when main marked
 * it `retryable: false` (`not-installed`, `version-gated`, `seed-fallback` —
 * causes that won't change on the next picker open, so there is no point
 * respawning a ~120MB language-server process to ask again). A `not-running`/
 * `not-signed-in` degradation is the opposite case: discovery failed because
 * the Antigravity IDE was closed or signed out at that moment, which the user
 * can fix without restarting Kleron, so the next picker open should try
 * again rather than show a stale "could not reach the language server"
 * banner indefinitely.
 */
function cachedCatalogIsAuthoritative(): boolean {
  return health.value.state === 'ok' || health.value.retryable === false
}

/**
 * Fetch the Antigravity model catalog. A catalog already in memory is left
 * alone (no re-fetch) unless `force` is passed, or the cached result came
 * from a retryable degraded discovery (see `cachedCatalogIsAuthoritative`) —
 * mirrors useCatalogModels.ts's `listModels(force = false)` shape — so
 * opening several pickers in one session doesn't round-trip through IPC
 * (spawn/attach + a Heartbeat RPC) on every open for a catalog that
 * essentially never changes mid-session.
 */
async function listModels(force = false): Promise<void> {
  watchOptIn()
  if (!isEnabled()) return
  if (inFlight) return inFlight
  if (!force && models.value.length > 0 && cachedCatalogIsAuthoritative()) return
  loading.value = true
  const run = (async () => {
    try {
      const res = await window.api.antigravityListModels()
      // Turned off while the call was in flight: keep the reset catalog.
      if (!isEnabled()) return
      models.value = res.models
      health.value = res.health
      installed.value = res.health.reason !== 'not-installed'
    } catch (err) {
      models.value = []
      health.value = {
        state: 'degraded',
        reason: 'not-running',
        detail: err instanceof Error ? err.message : String(err)
      }
    } finally {
      loading.value = false
      inFlight = null
    }
  })()
  inFlight = run
  return run
}

/**
 * The lazy-discovery trigger every picker (AgentSelector,
 * CommandPalette, the two Kanban pickers) should call from its own open/mount
 * hook, instead of hand-rolling `void listModels()` plus a duplicated
 * explanatory comment. Discovery stays deliberately lazy here — it can spawn
 * a ~120MB local language-server process — this only centralizes the trigger
 * and the "already loaded" guard, it does not make discovery eager.
 */
function ensureModelsLoaded(): void {
  void listModels()
}

const OFF_NOTICE_KEY = 'kleron.antigravity.offNoticeShown'

/**
 * Tell a user whose chat used Antigravity why it's gone. Shown once per
 * install: it explains the migration to off, and a user who later turns
 * Antigravity off again did it themselves. The chat falls back to the default
 * agent (useAgentConfig treats the brand as unavailable while it's off).
 */
function noticeAntigravityOff(): void {
  try {
    if (localStorage.getItem(OFF_NOTICE_KEY)) return
    localStorage.setItem(OFF_NOTICE_KEY, '1')
  } catch {
    // Storage unavailable: show it anyway rather than never.
  }
  notifyError({
    title: 'Antigravity is now off',
    description:
      "Using Antigravity through Kleron breaches Google's terms and can get your Antigravity and Gemini accounts suspended, so it's off until you turn it on. Chats that used it now use your default agent.",
    icon: 'i-lucide-shield-alert',
    actions: [
      {
        label: 'Open settings',
        icon: 'i-lucide-settings',
        onClick: () => openSettingsAt({ query: 'antigravity.enabled' })
      }
    ]
  })
}

/**
 * The same trigger for a restored or sticky agent selection: loads only when
 * `agentId` is an Antigravity model, or explains why it can't while the opt-in
 * is off. The literal prefix stands in for `ANTIGRAVITY_AGENT_PREFIX`, since
 * useAgentConfig already imports this module.
 */
export function ensureModelsForAgent(agentId: string | null | undefined): void {
  if (!agentId?.startsWith('antigravity:')) return
  if (isEnabled()) ensureModelsLoaded()
  else noticeAntigravityOff()
}

export function useAntigravityModels(): {
  enabled: ComputedRef<boolean>
  models: typeof models
  health: typeof health
  loading: typeof loading
  installed: typeof installed
  listModels: typeof listModels
  ensureModelsLoaded: typeof ensureModelsLoaded
  checkInstalled: typeof checkInstalled
} {
  return {
    enabled: computed(isEnabled),
    models,
    health,
    loading,
    installed,
    listModels,
    ensureModelsLoaded,
    checkInstalled
  }
}
