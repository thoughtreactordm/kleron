// Reads the Vercel AI Gateway credit balance from the `/credits` endpoint under its base URL, with
// the user's API key. The gateway reports balances and usage as decimal strings.

import { makeUsageSnapshot, type ProviderUsageCredits } from '@shared/providerUsage'
import { createApiKeyUsageFetcher, fetchJson, type ProviderUsageFetcher } from './types'

export const DEFAULT_VERCEL_GATEWAY_BASE_URL = 'https://ai-gateway.vercel.sh/v1'

/**
 * Expected payload `{ balance: string | number, total_used: string | number }`. An unrecognised
 * shape returns an empty array.
 */
export function parseVercelGatewayCredits(raw: unknown): ProviderUsageCredits[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return []
  }

  const record = raw as Record<string, unknown>
  const rawBalance = record.balance
  const rawTotalUsed = record.total_used ?? record.totalUsed

  const hasBalance = typeof rawBalance === 'string' || typeof rawBalance === 'number'
  const hasTotalUsed = typeof rawTotalUsed === 'string' || typeof rawTotalUsed === 'number'

  if (!hasBalance && !hasTotalUsed) {
    return []
  }

  const balanceNum =
    typeof rawBalance === 'number'
      ? rawBalance
      : typeof rawBalance === 'string' && rawBalance.trim() !== ''
        ? Number(rawBalance)
        : NaN

  const totalUsedNum =
    typeof rawTotalUsed === 'number'
      ? rawTotalUsed
      : typeof rawTotalUsed === 'string' && rawTotalUsed.trim() !== ''
        ? Number(rawTotalUsed)
        : NaN

  const balance = Number.isFinite(balanceNum) ? balanceNum : null
  const totalUsed = Number.isFinite(totalUsedNum) ? totalUsedNum : null
  const total = balance !== null && totalUsed !== null ? balance + totalUsed : null

  return [
    {
      label: 'Credits',
      balance,
      total,
      unit: 'usd'
    }
  ]
}

export interface VercelGatewayUsageFetcherOptions {
  getBaseUrl?: () => string
}

export function createVercelGatewayUsageFetcher(
  options: VercelGatewayUsageFetcherOptions = {}
): ProviderUsageFetcher {
  return createApiKeyUsageFetcher({
    brand: 'vercel-gateway',
    secretKey: 'vercelGateway.apiKey',
    defaultBaseUrl: DEFAULT_VERCEL_GATEWAY_BASE_URL,
    getBaseUrl: options.getBaseUrl,
    async request(ctx, baseUrl, headers) {
      const raw = await fetchJson(ctx, `${baseUrl}/credits`, { method: 'GET', headers })
      return makeUsageSnapshot('vercel-gateway', {
        updatedAt: ctx.now,
        available: true,
        limitsAvailable: false,
        credits: parseVercelGatewayCredits(raw),
        source: 'api-key'
      })
    }
  })
}
