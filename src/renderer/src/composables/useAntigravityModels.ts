// ---------------------------------------------------------------------------
// useAntigravityModels — renderer seam for the Antigravity model catalog
// ---------------------------------------------------------------------------
//
// Lists the models `agy acp` offers (WS40-5), from a short session on the
// configured sign-in (`agy` owns a Google sign-in; a key or Vertex is passed
// through), with the plan it reported in `account`. `health` explains why a
// list is short or empty.
//
// Everything here sits behind the `antigravity.enabled` opt-in (WS40-2): while
// it's off the catalog is empty, `installed` is false, and nothing asks main
// to probe or spawn `agy`. Switching the sign-in drops the catalog, since each
// lists different models.

import { computed, effectScope, ref, watch, type ComputedRef } from 'vue'
import type {
  AntigravityAccount,
  AntigravityCatalogHealth,
  AntigravityModelVendor
} from '@shared/antigravityCatalog'
import { useSettingsStore } from '@renderer/stores/settings'
import { openSettingsAt } from '@renderer/composables/openSettingsAt'
import { notifyError } from '@renderer/utils/notifyError'

export type { AntigravityAccount, AntigravityCatalogHealth, AntigravityModelVendor }

export interface AntigravityModelInfo {
  key: string
  displayName: string
  vendor?: AntigravityModelVendor
}

const models = ref<AntigravityModelInfo[]>([])
const health = ref<AntigravityCatalogHealth>({ state: 'ok' })
/** The sign-in and the Google plan the last session reported. */
const account = ref<AntigravityAccount | null>(null)
/** The session's `mode` values, which decide whether Plan is offered. */
const modes = ref<string[]>([])
const loading = ref(false)
/**
 * Whether Antigravity is installed, known before discovery ever runs, so a
 * picker can reserve its brand slot on first paint instead of snapping one in
 * once the (lazy) catalog lands.
 */
const installed = ref(false)

let inFlight: Promise<void> | null = null
let installProbe: Promise<void> | null = null
/** When the last discovery came back degraded (0: not since the last reset). */
let failedAt = 0
/**
 * How long a degraded result stands before an unforced call tries again.
 * Callers that re-run whenever the catalog changes (the chat store's
 * `availableAgents` watcher, for each chat on an Antigravity model) otherwise
 * turn one failed read into a loop: each failure writes a fresh `health`,
 * which re-fires them, and each try spawns `agy`.
 */
const RETRY_GAP_MS = 30_000

/**
 * The `antigravity.enabled` opt-in. Read through the store on every call, not
 * a module-level computed, which would pin the first Pinia's store.
 */
function isEnabled(): boolean {
  return useSettingsStore().get('antigravity.enabled') === true
}

/** What decides which models the catalog lists: the opt-in and the sign-in. */
function catalogKey(): string {
  const settings = useSettingsStore()
  return [settings.get('antigravity.enabled') === true, settings.get('antigravity.apiAuth')].join(
    '|'
  )
}

/** Drop everything learned for another opt-in or sign-in. */
function resetCatalog(): void {
  models.value = []
  health.value = { state: 'ok' }
  account.value = null
  modes.value = []
  installed.value = false
  installProbe = null
  failedAt = 0
}

// Detached so a watcher first set up inside a component outlives its unmount.
let optInWatched = false
function watchOptIn(): void {
  if (optInWatched) return
  optInWatched = true
  effectScope(true).run(() => {
    watch(catalogKey, () => {
      resetCatalog()
      if (isEnabled()) void checkInstalled()
    })
  })
}

/** Boot-time install probe — a filesystem check in main, never an `agy` spawn. */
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
 * it `retryable: false` (`not-installed`, a key sign-in with no key: causes
 * that won't change on the next picker open). A `not-running`/`not-signed-in`
 * degradation is the opposite case: the user can fix it without restarting
 * Kleron, so the next picker open should try again rather than show a stale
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
 * opening several pickers in one session doesn't start a short `agy acp`
 * session on every open for a catalog that essentially never changes
 * mid-session.
 */
async function listModels(force = false): Promise<void> {
  watchOptIn()
  if (!isEnabled()) return
  if (inFlight) return inFlight
  if (!force && models.value.length > 0 && cachedCatalogIsAuthoritative()) return
  if (
    !force &&
    health.value.state === 'degraded' &&
    (health.value.retryable === false || Date.now() - failedAt < RETRY_GAP_MS)
  ) {
    return
  }
  loading.value = true
  const run = (async () => {
    try {
      const key = catalogKey()
      const res = await window.api.antigravityListModels(force)
      // Turned off or re-signed while the call was in flight: keep the reset catalog.
      if (!isEnabled() || catalogKey() !== key) return
      models.value = res.models
      health.value = res.health
      account.value = res.account ?? null
      modes.value = res.modes ?? []
      installed.value = res.health.reason !== 'not-installed'
      if (res.health.state === 'degraded') failedAt = Date.now()
    } catch (err) {
      models.value = []
      health.value = {
        state: 'degraded',
        reason: 'not-running',
        detail: err instanceof Error ? err.message : String(err)
      }
      failedAt = Date.now()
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
 * explanatory comment. Discovery stays deliberately lazy here — it spawns
 * `agy` — this only centralizes the trigger and the "already loaded" guard, it
 * does not make discovery eager.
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
      "Antigravity is off until you turn it on, because of Google's terms for third-party use. Kleron now chats through Google's own Antigravity CLI (`agy`). Chats that used it now use your default agent.",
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
  account: typeof account
  modes: typeof modes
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
    account,
    modes,
    loading,
    installed,
    listModels,
    ensureModelsLoaded,
    checkInstalled
  }
}
