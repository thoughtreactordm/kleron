// ---------------------------------------------------------------------------
// useCatalogModels — renderer seam for key-gated HTTP-agentic model catalogs
// ---------------------------------------------------------------------------
//
// Lists a brand's models via main (`httpAgentic:listModels`) once its API key
// is configured. The catalog is the same source the HttpProvider probe uses, so
// picker badges (tools / vision) match session-start capability resolution.
// State is a module-level singleton per brand; it refreshes when secrets:changed
// reports that brand's key (CATALOG_BRANDS[brand].secretKey) flipping on or off.

import { ref, type Ref } from 'vue'
import { CATALOG_BRANDS, type CatalogModelInfo } from '@shared/httpAgentic'
import type { AgentBrand } from '@shared/adapters/types'

interface CatalogState {
  models: Ref<CatalogModelInfo[]>
  loading: Ref<boolean>
  error: Ref<string | null>
  listModels: (force?: boolean) => Promise<void>
}

const states = new Map<AgentBrand, CatalogState>()
let secretsUnsub: (() => void) | null = null

function ensureSecretsSubscription(): void {
  if (secretsUnsub) return
  if (typeof window === 'undefined' || !window.api?.onSecretsChanged) return
  secretsUnsub = window.api.onSecretsChanged((status) => {
    for (const [brand, state] of states) {
      const secretKey = CATALOG_BRANDS[brand]?.secretKey
      if (!secretKey) continue
      if (status.configured[secretKey]) {
        void state.listModels()
      } else {
        state.models.value = []
        state.error.value = null
      }
    }
  })
}

function createState(brand: AgentBrand): CatalogState {
  const models = ref<CatalogModelInfo[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)
  let inFlight: Promise<void> | null = null

  async function listModels(force = false): Promise<void> {
    ensureSecretsSubscription()
    if (inFlight && !force) return inFlight
    loading.value = true
    error.value = null
    const run = (async () => {
      try {
        const res = await window.api.httpAgenticListModels(brand, force)
        if (res.ok) {
          models.value = res.result
        } else {
          models.value = []
          if (res.error.type !== 'NOT_CONFIGURED') error.value = res.error.message
        }
      } catch (err) {
        models.value = []
        error.value = err instanceof Error ? err.message : String(err)
      } finally {
        loading.value = false
        inFlight = null
      }
    })()
    inFlight = run
    return run
  }

  return { models, loading, error, listModels }
}

export function useCatalogModels(brand: AgentBrand): CatalogState {
  ensureSecretsSubscription()
  let state = states.get(brand)
  if (!state) {
    state = createState(brand)
    states.set(brand, state)
  }
  return state
}
