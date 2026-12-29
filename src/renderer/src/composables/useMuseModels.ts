// Lists the models `muse acp` offers, from a short session on Muse's own login (Kleron never sees
// a token). `health` explains a short or empty list. Discovery is lazy: nothing spawns `muse` until a
// picker or a restored Muse chat asks for the list.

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
/** When the last discovery came back degraded (0: not since the last reset). */
let failedAt = 0
/**
 * How long a degraded result stands before an unforced call tries again. Without it, callers that
 * re-run on catalog change loop: each failure writes a fresh `health`, which re-fires them, and
 * each try spawns `muse`.
 */
const RETRY_GAP_MS = 30_000

/**
 * Whether the cached catalog can be trusted without re-fetching: any success, or a degraded result
 * main marks `retryable: false` (`not-installed`). `not-running` and `not-signed-in` are fixable
 * without a restart, so the next picker open retries.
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
  listModels: typeof listModels
  ensureModelsLoaded: typeof ensureModelsLoaded
} {
  return {
    models,
    health,
    modes,
    loading,
    listModels,
    ensureModelsLoaded
  }
}
