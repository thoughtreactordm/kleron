import { describe, it, expect, vi } from 'vitest'
import { createOpenRouterUsageFetcher, parseOpenRouterUsage } from '../openrouterUsage'
import type { UsageFetchContext } from '../types'
import type { SecretSettingKey } from '@shared/settings/secrets'

function createFakeContext(overrides: Partial<UsageFetchContext> = {}): UsageFetchContext {
  return {
    now: 1_790_000_000_000,
    env: {},
    homeDir: '/home/u',
    platform: 'linux',
    log: () => {},
    fetch: vi.fn(),
    getSecret: (k: SecretSettingKey) => (k === 'openrouter.apiKey' ? 'sk-or-test' : ''),
    ...overrides
  }
}

describe('parseOpenRouterUsage', () => {
  it('parses positive limit and usage into a 25% key_limit window with formatted subtitle', () => {
    const result = parseOpenRouterUsage(
      {
        data: {
          limit: 10,
          usage: 2.5
        }
      },
      null
    )
    expect(result.windows).toEqual([
      {
        id: 'key_limit',
        label: 'Key limit',
        subtitle: '$2.50 of $10.00',
        percentUsed: 25,
        resetsAt: null,
        windowMinutes: null
      }
    ])
  })

  it('produces no window when limit is null', () => {
    const result = parseOpenRouterUsage(
      {
        data: {
          limit: null,
          usage: 2.5
        }
      },
      null
    )
    expect(result.windows).toEqual([])
  })

  it('calculates credit balance from total credits and usage', () => {
    const result = parseOpenRouterUsage(null, {
      data: {
        total_credits: 20,
        total_usage: 5
      }
    })
    expect(result.credits).toEqual([
      {
        label: 'Credits',
        balance: 15,
        total: 20,
        unit: 'usd'
      }
    ])
  })

  it('identifies free tier and labeled keys for planName', () => {
    const freeTier = parseOpenRouterUsage(
      {
        data: {
          is_free_tier: true,
          label: 'my-key'
        }
      },
      null
    )
    expect(freeTier.planName).toBe('Free tier')

    const labeled = parseOpenRouterUsage(
      {
        data: {
          is_free_tier: false,
          label: 'work-key'
        }
      },
      null
    )
    expect(labeled.planName).toBe('Key: work-key')

    const unlabeled = parseOpenRouterUsage({ data: {} }, null)
    expect(unlabeled.planName).toBeNull()
  })
})

describe('createOpenRouterUsageFetcher', () => {
  it('returns signedOut snapshot without calling fetch when API key is missing', async () => {
    const fetchMock = vi.fn()
    const ctx = createFakeContext({
      getSecret: () => '',
      fetch: fetchMock
    })
    const fetcher = createOpenRouterUsageFetcher()
    const snapshot = await fetcher.fetch(ctx)

    expect(fetchMock).not.toHaveBeenCalled()
    expect(snapshot.signedOut).toBe(true)
    expect(snapshot.available).toBe(false)
    expect(snapshot.source).toBe('api-key')
    expect(snapshot.error).toBe('No OpenRouter API key set (Settings → Providers & Keys).')
  })

  it('merges key and credits when both endpoints succeed and sends Authorization header', async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/auth/key')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                label: 'main',
                limit: 50,
                usage: 10
              }
            }),
            { status: 200 }
          )
        )
      }
      if (url.includes('/credits')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                total_credits: 100,
                total_usage: 25
              }
            }),
            { status: 200 }
          )
        )
      }
      return Promise.resolve(new Response('Not found', { status: 404 }))
    })

    const ctx = createFakeContext({ fetch: fetchMock })
    const fetcher = createOpenRouterUsageFetcher()
    const snapshot = await fetcher.fetch(ctx)

    expect(snapshot.available).toBe(true)
    expect(snapshot.limitsAvailable).toBe(true)
    expect(snapshot.source).toBe('api-key')
    expect(snapshot.planName).toBe('Key: main')
    expect(snapshot.windows).toHaveLength(1)
    expect(snapshot.windows[0]).toEqual({
      id: 'key_limit',
      label: 'Key limit',
      subtitle: '$10.00 of $50.00',
      percentUsed: 20,
      resetsAt: null,
      windowMinutes: null
    })
    expect(snapshot.credits).toEqual([
      {
        label: 'Credits',
        balance: 75,
        total: 100,
        unit: 'usd'
      }
    ])
    expect(snapshot.error).toBeNull()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    for (const call of fetchMock.mock.calls) {
      const init = call[1] as RequestInit
      expect(init.headers).toMatchObject({
        Authorization: 'Bearer sk-or-test',
        Accept: 'application/json'
      })
    }
  })

  it('returns available snapshot with key window when /credits fails', async () => {
    const logs: string[] = []
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/auth/key')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                label: 'restricted',
                limit: 10,
                usage: 2
              }
            }),
            { status: 200 }
          )
        )
      }
      if (url.includes('/credits')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              error: { message: 'Management permission required' }
            }),
            { status: 403 }
          )
        )
      }
      return Promise.resolve(new Response('Not found', { status: 404 }))
    })

    const ctx = createFakeContext({
      fetch: fetchMock,
      log: (msg) => logs.push(msg)
    })
    const fetcher = createOpenRouterUsageFetcher()
    const snapshot = await fetcher.fetch(ctx)

    expect(snapshot.available).toBe(true)
    expect(snapshot.windows).toHaveLength(1)
    expect(snapshot.windows[0].id).toBe('key_limit')
    expect(snapshot.credits).toEqual([])
    expect(snapshot.error).toBeNull()
    expect(logs.some((l) => l.includes('openrouter credits failed'))).toBe(true)
  })

  it('sends the attribution headers alongside the API key', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(new Response(JSON.stringify({ data: {} }), { status: 200 }))
      )
    const ctx = createFakeContext({ fetch: fetchMock })
    const fetcher = createOpenRouterUsageFetcher({
      headers: () => ({ 'HTTP-Referer': 'https://kleron.app', 'X-Title': 'Kleron' })
    })
    await fetcher.fetch(ctx)

    const init = fetchMock.mock.calls[0][1] as RequestInit
    expect(init.headers).toMatchObject({
      'HTTP-Referer': 'https://kleron.app',
      'X-Title': 'Kleron',
      Accept: 'application/json'
    })
    expect((init.headers as Record<string, string>).Authorization).toMatch(/^Bearer /)
  })

  it.each([401, 403])('marks snapshot signedOut when /auth/key returns %i', async (status) => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/auth/key')) {
        return Promise.resolve(
          new Response(JSON.stringify({ error: { message: 'Invalid API key' } }), { status })
        )
      }
      return Promise.resolve(
        new Response(JSON.stringify({ data: { total_credits: 10 } }), { status: 200 })
      )
    })

    const ctx = createFakeContext({ fetch: fetchMock })
    const fetcher = createOpenRouterUsageFetcher()
    const snapshot = await fetcher.fetch(ctx)

    expect(snapshot.signedOut).toBe(true)
    expect(snapshot.available).toBe(false)
    expect(snapshot.source).toBe('api-key')
    expect(snapshot.error).toBe('OpenRouter rejected the API key.')
  })

  it('strips trailing slash from configured base URL', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(new Response(JSON.stringify({ data: {} }), { status: 200 }))
      )
    const ctx = createFakeContext({ fetch: fetchMock })
    const fetcher = createOpenRouterUsageFetcher({
      getBaseUrl: () => 'https://openrouter.ai/api/v1/'
    })
    await fetcher.fetch(ctx)

    expect(fetchMock.mock.calls[0][0]).toBe('https://openrouter.ai/api/v1/auth/key')
    expect(fetchMock.mock.calls[1][0]).toBe('https://openrouter.ai/api/v1/credits')
  })
})
