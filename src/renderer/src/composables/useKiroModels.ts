// ---------------------------------------------------------------------------
// useKiroModels — renderer seam for the Kiro catalog (WS28-9)
// ---------------------------------------------------------------------------
//
// Lists what the installed Kiro account advertises: models, modes, per-model
// effort and image support. Main discovers it through one throwaway ACP
// session and pushes every change (including a live session's
// `config_option_update`) over `kiro:catalogChanged`. Lazy like Antigravity:
// a picker open or a restored Kiro selection triggers it, never app start.

import { ref } from 'vue'
import { createModelCatalogStore } from './createModelCatalogStore'
import {
  EMPTY_KIRO_CATALOG,
  type KiroCatalog,
  type KiroCatalogHealth,
  type KiroCatalogResult
} from '@shared/kiroCatalog'

/** Stable id prefix for synthesized Kiro agents (`kiro:<model id>`). */
export const KIRO_AGENT_PREFIX = 'kiro:'

const catalog = ref<KiroCatalog>(EMPTY_KIRO_CATALOG)
const health = ref<KiroCatalogHealth>({ state: 'ok' })
/** A discovery has answered at least once (ok or degraded). */
const loaded = ref(false)

let subscribed = false

function apply(result: KiroCatalogResult): void {
  catalog.value = result.catalog
  health.value = result.health
  loaded.value = true
}

/** Live-session updates from main, subscribed once on first use. */
function subscribe(): void {
  if (subscribed || typeof window === 'undefined' || !window.api?.onKiroCatalogChanged) return
  subscribed = true
  window.api.onKiroCatalogChanged(apply)
}

/**
 * Whether the cached catalog can be trusted without asking main again: a
 * successful discovery, or a failure retrying can't fix (not installed, too
 * old). A signed-out or busy Kiro is asked again on the next picker open.
 */
function cachedCatalogIsAuthoritative(): boolean {
  return loaded.value && (health.value.state === 'ok' || health.value.retryable === false)
}

const store = createModelCatalogStore({
  name: 'kiro catalog',
  before: subscribe,
  fresh: cachedCatalogIsAuthoritative,
  fetch: (force) => window.api.kiroListModels(force),
  apply,
  // A transient IPC failure keeps the last-known catalog; main reports real
  // discovery failures in-band, as degraded health.
  fail: () => {}
})
const loading = store.loading

/** Fetch the catalog. `force` re-runs discovery in main (palette, capability refresh). */
const listModels = store.load

/** The lazy trigger every picker calls on open. */
function ensureModelsLoaded(): void {
  void listModels()
}

/** Re-discover after a capability refresh, but only if Kiro was already in use. */
function refreshIfLoaded(): void {
  if (loaded.value) void listModels(true)
}

/** The same trigger for a restored or sticky selection: loads only for a Kiro agent. */
export function ensureKiroModelsForAgent(agentId: string | null | undefined): void {
  if (agentId?.startsWith(KIRO_AGENT_PREFIX)) ensureModelsLoaded()
}

export function useKiroModels(): {
  catalog: typeof catalog
  health: typeof health
  loading: typeof loading
  loaded: typeof loaded
  listModels: typeof listModels
  ensureModelsLoaded: typeof ensureModelsLoaded
  refreshIfLoaded: typeof refreshIfLoaded
} {
  return { catalog, health, loading, loaded, listModels, ensureModelsLoaded, refreshIfLoaded }
}
