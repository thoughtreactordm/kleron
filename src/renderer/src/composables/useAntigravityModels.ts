// Antigravity model catalog: the models `agy acp` offers, from a short session on the configured
// sign-in. `health` explains a short or empty list. While `antigravity.enabled` is off the catalog
// stays empty and nothing probes or spawns `agy`. Switching sign-in drops the catalog.

import { computed, effectScope, ref, watch, type ComputedRef } from 'vue'
import type {
  AntigravityAccount,
  AntigravityCatalogHealth,
  AntigravityModelVendor
} from '@shared/antigravityCatalog'
import { useSettingsStore } from '@renderer/stores/settings'
import { openSettingsAt } from '@renderer/composables/openSettingsAt'
import { notifyError } from '@renderer/utils/notifyError'
import { createModelCatalogStore } from './createModelCatalogStore'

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
/**
 * Whether Antigravity is installed, known before discovery ever runs, so a
 * picker can reserve its brand slot on first paint instead of snapping one in
 * once the (lazy) catalog lands.
 */
const installed = ref(false)

let installProbe: Promise<void> | null = null
/** When the last discovery came back degraded (0: not since the last reset). */
let failedAt = 0
/**
 * How long a degraded result stands before an unforced call retries. Without this, callers that
 * re-run whenever the catalog changes would loop: each failure writes a fresh `health`, which
 * re-fires them, and each try spawns `agy`.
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
 * Whether the cached catalog can be reused without re-fetching. A success always qualifies; a
 * degraded one only when main marks it `retryable: false` (not-installed, or a key sign-in with no
 * key). not-running and not-signed-in retry on the next picker open.
 */
function cachedCatalogIsAuthoritative(): boolean {
  return health.value.state === 'ok' || health.value.retryable === false
}

/** An unforced load leaves the cached catalog alone (see the two checks it combines). */
function catalogIsFresh(): boolean {
  if (models.value.length > 0 && cachedCatalogIsAuthoritative()) return true
  return (
    health.value.state === 'degraded' &&
    (health.value.retryable === false || Date.now() - failedAt < RETRY_GAP_MS)
  )
}

const store = createModelCatalogStore({
  name: 'antigravity catalog',
  before: () => {
    watchOptIn()
    return isEnabled()
  },
  fresh: catalogIsFresh,
  fetch: async (force) => {
    const key = catalogKey()
    return { key, res: await window.api.antigravityListModels(force) }
  },
  apply: ({ key, res }) => {
    // Turned off or re-signed while the call was in flight: keep the reset catalog.
    if (!isEnabled() || catalogKey() !== key) return
    models.value = res.models
    health.value = res.health
    account.value = res.account ?? null
    modes.value = res.modes ?? []
    installed.value = res.health.reason !== 'not-installed'
    if (res.health.state === 'degraded') failedAt = Date.now()
  },
  fail: (detail) => {
    models.value = []
    health.value = { state: 'degraded', reason: 'not-running', detail }
    failedAt = Date.now()
  }
})
const loading = store.loading

/**
 * Fetches the Antigravity model catalog. A catalog already in memory is kept unless `force` is
 * passed or it came from a retryable degraded discovery, so picker opens don't each spawn `agy
 * acp`. A degraded result stands for `RETRY_GAP_MS`.
 */
const listModels = store.load

/**
 * Lazy-discovery trigger for every picker's open or mount hook. Discovery stays deliberately lazy
 * because it spawns `agy`; this only centralizes the trigger and the already-loaded guard.
 */
function ensureModelsLoaded(): void {
  void listModels()
}

const OFF_NOTICE_KEY = 'kleron.antigravity.offNoticeShown'

/**
 * Tells a user whose chat used Antigravity why it's gone. Shown once per install, since it
 * explains the move to off; a user who turns it off again did it themselves. The chat falls back
 * to the default agent, as useAgentConfig treats the brand as unavailable while off.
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
    icon: 'i-tabler-shield-exclamation',
    actions: [
      {
        label: 'Open settings',
        icon: 'i-tabler-settings',
        onClick: () => openSettingsAt({ query: 'antigravity.enabled' })
      }
    ]
  })
}

/**
 * Trigger for a restored or sticky agent selection: loads only when `agentId` is an Antigravity
 * model, or explains why not while the opt-in is off. The literal prefix stands in for
 * `ANTIGRAVITY_AGENT_PREFIX`, since useAgentConfig imports this module.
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
