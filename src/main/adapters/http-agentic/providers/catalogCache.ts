// providers/catalogCache.ts — TTL + in-flight-dedupe cache for a provider's
// model catalog, keyed by `baseUrl|Authorization` so a changed endpoint or key
// refetches. Providers are constructed per resolve, so each provider module
// holds one module-level cache and reads through it. Every cache registers
// itself so a secrets change can drop them all at once.

import type { HttpProvider, ModelInfo } from './types'

const DEFAULT_TTL_MS = 5 * 60 * 1000

export interface CatalogCache {
  load(
    provider: Pick<HttpProvider, 'baseUrl' | 'authHeaders'>,
    fetchCatalog: () => Promise<ModelInfo[]>
  ): Promise<ModelInfo[]>
  invalidate(): void
}

const caches = new Set<CatalogCache>()

/** Drop every provider catalog (e.g. after an API key is set or cleared). */
export function invalidateAllCatalogs(): void {
  for (const cache of caches) cache.invalidate()
}

export function createCatalogCache(ttlMs = DEFAULT_TTL_MS): CatalogCache {
  let entry: { cacheKey: string; models: ModelInfo[]; fetchedAt: number } | null = null
  let inflight: { cacheKey: string; promise: Promise<ModelInfo[]> } | null = null

  const cache: CatalogCache = {
    load(provider, fetchCatalog) {
      const cacheKey = `${provider.baseUrl()}|${provider.authHeaders().Authorization ?? ''}`
      if (entry && entry.cacheKey === cacheKey && Date.now() - entry.fetchedAt < ttlMs) {
        return Promise.resolve(entry.models)
      }
      if (inflight && inflight.cacheKey === cacheKey) return inflight.promise

      const promise = fetchCatalog()
        .then((models) => {
          entry = { cacheKey, models, fetchedAt: Date.now() }
          if (inflight?.promise === promise) inflight = null
          return models
        })
        .catch((err) => {
          // surfaced: rethrown to the load() caller; only the in-flight slot is cleared here
          if (inflight?.promise === promise) inflight = null
          throw err
        })
      inflight = { cacheKey, promise }
      return promise
    },
    invalidate() {
      entry = null
      inflight = null
    }
  }
  caches.add(cache)
  return cache
}
