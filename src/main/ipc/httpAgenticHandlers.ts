import { resolveProvider } from '../adapters/http-agentic/providers/resolve'
import { providerErrorPayload } from '../adapters/http-agentic/providerErrors'
import { secretsReady } from '../services/secretsHost'
import type { AgentBrand } from '../../shared/adapters/types'
import type { CatalogListResult } from '../../shared/httpAgentic'
import {
  CATALOG_SOURCES,
  matchRunPricing,
  runPricingKey,
  type PricingCatalogs,
  type RunPricing,
  type RunPricingRequest
} from '../../shared/agents/runCost'
import { handleIpc } from './typedIpc'

/** Every pricing catalog that loads (they're cached); an unreachable one is skipped. */
async function loadPricingCatalogs(): Promise<PricingCatalogs> {
  await secretsReady()
  const loaded = await Promise.all(
    CATALOG_SOURCES.map(async (brand) => {
      try {
        return { brand, models: await resolveProvider(brand).listModels() }
      } catch {
        // an unreachable or unconfigured catalog is skipped; pricing is optional
        return null
      }
    })
  )
  return loaded.filter((c) => c !== null)
}

export function registerHttpAgenticHandlers(): void {
  handleIpc(
    'httpAgentic:listModels',
    async (_e, brand: AgentBrand, opts?: { force?: boolean }): Promise<CatalogListResult> => {
      await secretsReady()
      try {
        const provider = resolveProvider(brand)
        if (opts?.force === true) provider.invalidateCatalog?.()
        return { ok: true, result: await provider.listModels() }
      } catch (err) {
        // surfaced: returned to the renderer as ok:false with a provider error payload
        return { ok: false, error: providerErrorPayload(brand, err) }
      }
    }
  )

  // Catalog prices for agent runs, keyed by `runPricingKey`; null = no confident match.
  handleIpc(
    'httpAgentic:runPricing',
    async (_e, reqs: RunPricingRequest[]): Promise<Record<string, RunPricing | null>> => {
      const catalogs = await loadPricingCatalogs()
      return Object.fromEntries(
        reqs.map((req) => [runPricingKey(req), matchRunPricing(req, catalogs)])
      )
    }
  )
}
