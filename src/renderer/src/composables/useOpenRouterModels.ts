// ---------------------------------------------------------------------------
// useOpenRouterModels — renderer seam for the OpenRouter model catalog
// ---------------------------------------------------------------------------
//
// Lists models via main (`GET /api/v1/models`) once an API key is configured.
// The catalog is the same source the HttpProvider probe uses, so picker badges
// (tools / vision) match session-start capability resolution. Refreshes when
// secrets:changed reports the OpenRouter key flipping on or off.

import { ref } from 'vue'
import type { OpenRouterModelInfo } from '@shared/openrouter'

const models = ref<OpenRouterModelInfo[]>([])
const loading = ref(false)
const error = ref<string | null>(null)

let secretsUnsub: (() => void) | null = null
let inFlight: Promise<void> | null = null

function ensureSecretsSubscription(): void {
  if (secretsUnsub) return
  if (typeof window === 'undefined' || !window.api?.onSecretsChanged) return
  secretsUnsub = window.api.onSecretsChanged((status) => {
    if (status.configured['openrouter.apiKey']) {
      void listModels()
    } else {
      models.value = []
      error.value = null
    }
  })
}

async function listModels(force = false): Promise<void> {
  ensureSecretsSubscription()
  if (inFlight && !force) return inFlight
  loading.value = true
  error.value = null
  const run = (async () => {
    try {
      const res = await window.api.openrouterListModels(force)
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

export function useOpenRouterModels(): {
  models: typeof models
  loading: typeof loading
  error: typeof error
  listModels: typeof listModels
} {
  ensureSecretsSubscription()
  return { models, loading, error, listModels }
}
