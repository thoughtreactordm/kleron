// openrouterUsage.ts — OpenRouter API key quota and credit balance fetcher.
//
// Source: OpenRouter's key and credit endpoints:
//   • `GET ${base}/auth/key` returns key metadata, usage, limit, and tier info.
//   • `GET ${base}/credits` returns account credit totals (requires management key).
//
// If `/credits` fails (as it does for keys lacking account management permissions),
// the fetcher continues with key limit data alone. A 401 or 403 on `/auth/key`
// marks the snapshot signedOut ('OpenRouter rejected the API key.').

import {
  clampPercent,
  makeUsageSnapshot,
  type ProviderUsageCredits,
  type ProviderUsageWindow
} from '@shared/providerUsage'
import {
  createApiKeyUsageFetcher,
  fetchJson,
  isKeyRejection,
  type ProviderUsageFetcher
} from './types'

export const DEFAULT_OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1'

export interface OpenRouterRateLimit {
  requests?: number
  interval?: string
}

export interface OpenRouterKeyData {
  label?: string
  usage?: number
  limit?: number | null
  limit_remaining?: number | null
  is_free_tier?: boolean
  rate_limit?: OpenRouterRateLimit
}

export interface OpenRouterKeyResponse {
  data?: OpenRouterKeyData
}

export interface OpenRouterCreditsData {
  total_credits?: number
  total_usage?: number
}

export interface OpenRouterCreditsResponse {
  data?: OpenRouterCreditsData
}

export interface ParsedOpenRouterUsage {
  windows: ProviderUsageWindow[]
  credits: ProviderUsageCredits[]
  planName: string | null
}

export interface OpenRouterUsageFetcherOptions {
  getBaseUrl?: () => string
  /** OpenRouter's attribution headers (HTTP-Referer, X-Title), as on every other request. */
  headers?: () => Record<string, string>
}

/**
 * Turn raw responses from `/auth/key` and `/credits` into normalized windows,
 * credits, and planName.
 */
export function parseOpenRouterUsage(key: unknown, credits: unknown): ParsedOpenRouterUsage {
  const windows: ProviderUsageWindow[] = []
  const creditsList: ProviderUsageCredits[] = []

  let keyData: OpenRouterKeyData | undefined
  if (typeof key === 'object' && key !== null && 'data' in key) {
    const rawData = (key as { data?: unknown }).data
    if (typeof rawData === 'object' && rawData !== null) {
      keyData = rawData as OpenRouterKeyData
    }
  }

  if (keyData) {
    const limit = keyData.limit
    if (typeof limit === 'number' && Number.isFinite(limit) && limit > 0) {
      const usage =
        typeof keyData.usage === 'number' && Number.isFinite(keyData.usage) ? keyData.usage : 0
      windows.push({
        id: 'key_limit',
        label: 'Key limit',
        subtitle: `$${usage.toFixed(2)} of $${limit.toFixed(2)}`,
        percentUsed: clampPercent((usage / limit) * 100),
        resetsAt: null,
        windowMinutes: null
      })
    }
  }

  let creditsData: OpenRouterCreditsData | undefined
  if (typeof credits === 'object' && credits !== null && 'data' in credits) {
    const rawCredits = (credits as { data?: unknown }).data
    if (typeof rawCredits === 'object' && rawCredits !== null) {
      creditsData = rawCredits as OpenRouterCreditsData
    }
  }

  if (creditsData) {
    const totalCredits = creditsData.total_credits
    if (typeof totalCredits === 'number' && Number.isFinite(totalCredits)) {
      const totalUsage =
        typeof creditsData.total_usage === 'number' && Number.isFinite(creditsData.total_usage)
          ? creditsData.total_usage
          : 0
      creditsList.push({
        label: 'Credits',
        balance: Math.max(0, totalCredits - totalUsage),
        total: totalCredits,
        unit: 'usd'
      })
    }
  }

  const planName =
    keyData?.is_free_tier === true
      ? 'Free tier'
      : keyData?.label?.trim()
        ? `Key: ${keyData.label.trim()}`
        : null

  return { windows, credits: creditsList, planName }
}

export function createOpenRouterUsageFetcher(
  options: OpenRouterUsageFetcherOptions = {}
): ProviderUsageFetcher {
  return createApiKeyUsageFetcher({
    brand: 'openrouter',
    secretKey: 'openrouter.apiKey',
    defaultBaseUrl: DEFAULT_OPENROUTER_BASE_URL,
    getBaseUrl: options.getBaseUrl,
    headers: options.headers,
    async request(ctx, baseUrl, headers) {
      const [keyResult, creditsResult] = await Promise.allSettled([
        fetchJson<unknown>(ctx, `${baseUrl}/auth/key`, { method: 'GET', headers }),
        fetchJson<unknown>(ctx, `${baseUrl}/credits`, { method: 'GET', headers })
      ])
      // /credits needs a management key, so its failure is logged, not fatal.
      if (creditsResult.status === 'rejected') {
        ctx.log(`openrouter credits failed: ${errorText(creditsResult.reason)}`)
      }
      const creditsRaw = creditsResult.status === 'fulfilled' ? creditsResult.value : null

      if (keyResult.status === 'rejected') {
        // A rejected key is a sign-out, reported by the shared fetcher.
        if (isKeyRejection(keyResult.reason)) throw keyResult.reason
        // Any other /auth/key failure still shows what /credits returned.
        const keyMsg = errorText(keyResult.reason)
        ctx.log(`openrouter /auth/key failed: ${keyMsg}`)
        const { windows, credits, planName } = parseOpenRouterUsage(null, creditsRaw)
        return makeUsageSnapshot('openrouter', {
          updatedAt: ctx.now,
          available: windows.length > 0 || credits.length > 0,
          limitsAvailable: windows.length > 0,
          planName,
          windows,
          credits,
          source: 'api-key',
          error: keyMsg
        })
      }

      const { windows, credits, planName } = parseOpenRouterUsage(keyResult.value, creditsRaw)
      return makeUsageSnapshot('openrouter', {
        updatedAt: ctx.now,
        available: true,
        limitsAvailable: windows.length > 0,
        planName,
        windows,
        credits,
        source: 'api-key'
      })
    }
  })
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
