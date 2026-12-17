// ---------------------------------------------------------------------------
// useMuseModels — renderer seam for the Muse model catalog
// ---------------------------------------------------------------------------
//
// Lists the models `muse acp` offers, from a short session on Muse's own
// login (`muse login` — Kleron never sees a token), with `health` explaining
// why a list is short or empty. There is no opt-in gate and no sign-in
// switch (unlike Antigravity): the catalog is simply what the installed
// Muse offers, discovered lazily so first paint reserves the brand slot
// from the filesystem probe instead of spawning `muse` eagerly.

import { ref } from 'vue'
import type { MuseCatalogHealth } from '@shared/museCatalog'
import { createModelCatalogStore } from './createModelCatalogStore'

export type { MuseCatalogHealth }

export interface MuseModelInfo {
  key: string
  displayName: string
}

const models = ref<MuseModelInfo[]>([])
const health = ref<MuseCatalogHealth>({ state: 'ok' })
/** The session's `mode` values (Muse approval modes). */
const modes = ref<string[]>([])
/**
 * Whether Muse is installed, known before discovery ever runs, so a picker
 * can reserve its brand slot on first paint instead of snapping one in once
 * the (lazy) catalog lands.
 */
const installed = ref(false)

let installProbe: Promise<void> | null = null
/** When the last discovery came back degraded (0: not since the last reset). */
let failedAt = 0
/**
 * How long a degraded result stands before an unforced call tries again.
 * Callers that re-run whenever the catalog changes otherwise turn one failed
 * read into a loop: each failure writes a fresh `health`, which re-fires
 * them, and each try spawns `muse`. (Same guard as Antigravity's catalog.)
 */
const RETRY_GAP_MS = 30_000

/** Boot-time install probe — a filesystem check in main, never a `muse` spawn. */
function checkInstalled(): Promise<void> {
  installProbe ??= (async () => {
    try {
      installed.value = await window.api.museIsInstalled()
    } catch {
      // Safely fall back to `false`: if the probe fails, we assume Muse is not installed.
      // This aligns with AGENTS.md and DIAGNOSTICS.md, which state that a failed probe
      // should not block the application but instead treat the agent as unavailable.
      installed.value = false
    }
  })()
  return installProbe
}

/**
 * Whether the cached catalog can be trusted without re-fetching. A successful
 * discovery always qualifies. A degraded one only qualifies when main marked
 * it `retryable: false` (`not-installed`: a cause that won't change on the
 * next picker open). A `not-running`/`not-signed-in` degradation is the
 * opposite case: the user can fix it without restarting Kleron, so the next
 * picker open should try again rather than show a stale banner indefinitely.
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
  name: 'muse catalog',
  before: () => true,
  fresh: catalogIsFresh,
  fetch: async (force) => ({ key: 'muse', res: await window.api.museListModels(force) }),
  apply: ({ res }) => {
    models.value = res.models
    health.value = res.health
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

/** Fetch the Muse model catalog (cached unless `force`, or the cache is a retryable degradation). */
const listModels = store.load

/** The lazy-discovery trigger pickers call, instead of hand-rolling `void listModels()`. */
function ensureModelsLoaded(): void {
  void listModels()
}

/**
 * The same trigger for a restored or sticky agent selection: loads only when
 * `agentId` is a Muse model. The literal prefix stands in for the agent-id
 * shape, since useAgentConfig already imports this module.
 */
export function ensureModelsForAgent(agentId: string | null | undefined): void {
  if (!agentId?.startsWith('muse-')) return
  ensureModelsLoaded()
}

export function useMuseModels(): {
  models: typeof models
  health: typeof health
  modes: typeof modes
  loading: typeof loading
  installed: typeof installed
  listModels: typeof listModels
  ensureModelsLoaded: typeof ensureModelsLoaded
  checkInstalled: typeof checkInstalled
} {
  return {
    models,
    health,
    modes,
    loading,
    installed,
    listModels,
    ensureModelsLoaded,
    checkInstalled
  }
}
