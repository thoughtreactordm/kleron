// ---------------------------------------------------------------------------
// useCatalogModels — renderer seam for key-gated HTTP-agentic model catalogs
// ---------------------------------------------------------------------------
//
// Lists a brand's models via main (`httpAgentic:listModels`) once its API key
// is configured. The catalog is the same source the HttpProvider probe uses, so
// picker badges (tools / vision) match session-start capability resolution.
// State is a module-level singleton per brand; it refreshes when secrets:changed
// reports that brand's key (CATALOG_BRANDS[brand].secretKey) flipping on or off.

import { ref, watch, type Ref } from 'vue'
import { CATALOG_BRANDS, catalogBrands, type CatalogModelInfo } from '@shared/httpAgentic'
import type { AgentBrand } from '@shared/adapters/types'
import { createModelCatalogStore } from './createModelCatalogStore'
import { useSecretsStatus } from './useSecretsStatus'

interface CatalogState {
  models: Ref<CatalogModelInfo[]>
  loading: Ref<boolean>
  error: Ref<string | null>
  listModels: (force?: boolean) => Promise<void>
}

const states = new Map<AgentBrand, CatalogState>()

/** Once per window. Share the account UI's initial status read and subsequent key changes. */
export function useCatalogSync(): void {
  // Replacing one key with another keeps its configured flag true.
  watch(
    useSecretsStatus(),
    (status) => {
      if (!status) return
      for (const brand of catalogBrands()) {
        const key = CATALOG_BRANDS[brand]?.secretKey
        if (!key) continue
        const state = useCatalogModels(brand)
        if (status.configured[key]) void state.listModels()
        else {
          state.models.value = []
          state.error.value = null
        }
      }
    },
    { immediate: true }
  )
}

function createState(brand: AgentBrand): CatalogState {
  const models = ref<CatalogModelInfo[]>([])
  const error = ref<string | null>(null)

  const { loading, load } = createModelCatalogStore({
    name: `${brand} model catalog`,
    fetch: (force) => {
      error.value = null
      return window.api.httpAgenticListModels(brand, force)
    },
    apply: (res) => {
      // The key may have been removed while this request was in flight.
      const key = CATALOG_BRANDS[brand]?.secretKey
      if (key && useSecretsStatus().value?.configured[key] === false) return
      if (res.ok) {
        models.value = res.result
      } else {
        models.value = []
        if (res.error.type !== 'NOT_CONFIGURED') error.value = res.error.message
      }
    },
    fail: (message) => {
      models.value = []
      error.value = message
    }
  })

  return { models, loading, error, listModels: load }
}

export function useCatalogModels(brand: AgentBrand): CatalogState {
  let state = states.get(brand)
  if (!state) {
    state = createState(brand)
    states.set(brand, state)
  }
  return state
}
