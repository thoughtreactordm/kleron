// ---------------------------------------------------------------------------
// useAntigravityModels — renderer seam for the Antigravity Cascade catalog
// ---------------------------------------------------------------------------
//
// Lists models discovered live off the local Antigravity language server (no
// API key — auth rides the user's existing Antigravity IDE login). Falls back
// to a small seed list when discovery fails; `health` explains why.

import { ref } from 'vue'

export interface AntigravityModelInfo {
  key: string
  displayName: string
}

export interface AntigravityCatalogHealth {
  state: 'ok' | 'degraded'
  reason?: 'version-gated' | 'not-installed' | 'not-signed-in' | 'not-running' | 'seed-fallback'
  detail?: string
  retryable?: boolean
}

const models = ref<AntigravityModelInfo[]>([])
const health = ref<AntigravityCatalogHealth>({ state: 'ok' })
const loading = ref(false)

let inFlight: Promise<void> | null = null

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
 * mirrors useOpenRouterModels.ts's `listModels(force = false)` shape — so
 * opening several pickers in one session doesn't round-trip through IPC
 * (spawn/attach + a Heartbeat RPC) on every open for a catalog that
 * essentially never changes mid-session.
 */
async function listModels(force = false): Promise<void> {
  if (inFlight) return inFlight
  if (!force && models.value.length > 0 && cachedCatalogIsAuthoritative()) return
  loading.value = true
  const run = (async () => {
    try {
      const res = await window.api.antigravityListModels()
      models.value = res.models
      health.value = res.health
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
 * The lazy-discovery trigger every picker (AgentSelector, SpecToolbar,
 * CommandPalette, the two Kanban pickers) should call from its own open/mount
 * hook, instead of hand-rolling `void listModels()` plus a duplicated
 * explanatory comment. Discovery stays deliberately lazy here — it can spawn
 * a ~120MB local language-server process — this only centralizes the trigger
 * and the "already loaded" guard, it does not make discovery eager.
 */
function ensureModelsLoaded(): void {
  void listModels()
}

export function useAntigravityModels(): {
  models: typeof models
  health: typeof health
  loading: typeof loading
  listModels: typeof listModels
  ensureModelsLoaded: typeof ensureModelsLoaded
} {
  return { models, health, loading, listModels, ensureModelsLoaded }
}
