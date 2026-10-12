import { describe, expect, it, vi } from 'vitest'
import type { ProviderUsageSnapshot } from '@shared/providerUsage'
import type { SecretSettingKey } from '@shared/settings/secrets'
import type { UsageFetchContext } from '../types'
import {
  createVercelGatewayUsageFetcher,
  DEFAULT_VERCEL_GATEWAY_BASE_URL,
  parseVercelGatewayCredits
} from '../vercelGatewayUsage'

function createFakeContext(overrides: Partial<UsageFetchContext> = {}): UsageFetchContext {
  return {
    now: 1_790_000_000_000,
    env: {},
    homeDir: '/home/u',
    platform: 'linux',
    log: vi.fn(),
    fetch: vi.fn() as unknown as typeof globalThis.fetch,
    getSecret: (k: SecretSettingKey): string => (k === 'vercelGateway.apiKey' ? 'vck-test' : ''),
    ...overrides
  }
}

describe('parseVercelGatewayCredits', () => {
  it('parses string decimal balance and total_used into numbers', () => {
    const credits = parseVercelGatewayCredits({
      balance: '12.50',
      total_used: '7.50'
    })
    expect(credits).toEqual([
      {
        label: 'Credits',
        balance: 12.5,
        total: 20,
        unit: 'usd'
      }
    ])
  })

  it('parses numeric balance and total_used', () => {
    const credits = parseVercelGatewayCredits({
      balance: 12.5,
      total_used: 7.5
    })
    expect(credits).toEqual([
      {
        label: 'Credits',
        balance: 12.5,
        total: 20,
        unit: 'usd'
      }
    ])
  })

  it('returns empty array when given unrecognised or garbage payloads', () => {
    expect(parseVercelGatewayCredits(null)).toEqual([])
    expect(parseVercelGatewayCredits(undefined)).toEqual([])
    expect(parseVercelGatewayCredits('garbage')).toEqual([])
    expect(parseVercelGatewayCredits(123)).toEqual([])
    expect(parseVercelGatewayCredits([])).toEqual([])
    expect(parseVercelGatewayCredits({})).toEqual([])
    expect(parseVercelGatewayCredits({ error: 'not_found' })).toEqual([])
  })

  it('handles non-finite balance or total_used gracefully', () => {
    const credits = parseVercelGatewayCredits({
      balance: 'invalid',
      total_used: '7.50'
    })
    expect(credits).toEqual([
      {
        label: 'Credits',
        balance: null,
        total: null,
        unit: 'usd'
      }
    ])
  })

  it('handles missing total_used gracefully', () => {
    const credits = parseVercelGatewayCredits({
      balance: '12.50'
    })
    expect(credits).toEqual([
      {
        label: 'Credits',
        balance: 12.5,
        total: null,
        unit: 'usd'
      }
    ])
  })
})

describe('createVercelGatewayUsageFetcher', () => {
  it('returns signedOut snapshot without calling fetch when API key is missing', async () => {
    const fetchMock = vi.fn()
    const ctx = createFakeContext({
      fetch: fetchMock as unknown as typeof globalThis.fetch,
      getSecret: () => ''
    })
    const fetcher = createVercelGatewayUsageFetcher()
    const snapshot: ProviderUsageSnapshot = await fetcher.fetch(ctx)

    expect(fetchMock).not.toHaveBeenCalled()
    expect(snapshot).toMatchObject({
      brand: 'vercel-gateway',
      available: false,
      signedOut: true,
      source: 'api-key',
      error: 'No Vercel AI Gateway API key set (Settings → Providers & Keys).'
    })
  })

  it('calls credits endpoint with Authorization header and populates credits on success', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          balance: '12.50',
          total_used: '7.50'
        }),
        { status: 200 }
      )
    )
    const ctx = createFakeContext({
      fetch: fetchMock as unknown as typeof globalThis.fetch
    })
    const fetcher = createVercelGatewayUsageFetcher()
    const snapshot: ProviderUsageSnapshot = await fetcher.fetch(ctx)

    expect(fetchMock).toHaveBeenCalledWith(
      `${DEFAULT_VERCEL_GATEWAY_BASE_URL}/credits`,
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          Authorization: 'Bearer vck-test',
          Accept: 'application/json'
        })
      })
    )
    expect(snapshot).toMatchObject({
      brand: 'vercel-gateway',
      available: true,
      limitsAvailable: false,
      source: 'api-key',
      planName: null,
      windows: [],
      credits: [
        {
          label: 'Credits',
          balance: 12.5,
          total: 20,
          unit: 'usd'
        }
      ],
      error: null
    })
  })

  it('returns signedOut snapshot when credits endpoint returns 401', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }))
    const ctx = createFakeContext({
      fetch: fetchMock as unknown as typeof globalThis.fetch
    })
    const fetcher = createVercelGatewayUsageFetcher()
    const snapshot: ProviderUsageSnapshot = await fetcher.fetch(ctx)

    expect(snapshot).toMatchObject({
      brand: 'vercel-gateway',
      available: false,
      signedOut: true,
      source: 'api-key',
      error: 'Vercel AI Gateway rejected the API key.'
    })
  })

  it('returns signedOut snapshot when credits endpoint returns 403', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }))
    const ctx = createFakeContext({
      fetch: fetchMock as unknown as typeof globalThis.fetch
    })
    const fetcher = createVercelGatewayUsageFetcher()
    const snapshot: ProviderUsageSnapshot = await fetcher.fetch(ctx)

    expect(snapshot).toMatchObject({
      brand: 'vercel-gateway',
      available: false,
      signedOut: true,
      source: 'api-key',
      error: 'Vercel AI Gateway rejected the API key.'
    })
  })

  it('respects options.getBaseUrl and strips trailing slash', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          balance: '10.00',
          total_used: '5.00'
        }),
        { status: 200 }
      )
    )
    const ctx = createFakeContext({
      fetch: fetchMock as unknown as typeof globalThis.fetch
    })
    const fetcher = createVercelGatewayUsageFetcher({
      getBaseUrl: () => 'https://custom-gateway.vercel.sh/v1/'
    })
    await fetcher.fetch(ctx)

    expect(fetchMock).toHaveBeenCalledWith(
      'https://custom-gateway.vercel.sh/v1/credits',
      expect.objectContaining({
        method: 'GET'
      })
    )
  })

  it('returns error snapshot without signedOut on non-auth HTTP errors', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response('Internal Server Error', { status: 500 }))
    const ctx = createFakeContext({
      fetch: fetchMock as unknown as typeof globalThis.fetch
    })
    const fetcher = createVercelGatewayUsageFetcher()
    const snapshot: ProviderUsageSnapshot = await fetcher.fetch(ctx)

    expect(snapshot.available).toBe(false)
    expect(snapshot.signedOut).toBeUndefined()
    expect(snapshot.error).toContain('HTTP 500')
  })
})
