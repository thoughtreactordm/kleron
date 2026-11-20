import { describe, expect, it, vi } from 'vitest'
import {
  claudeKeychainServiceNames,
  createClaudeUsageFetcher,
  describeClaudePlan,
  parseClaudeUsage,
  readClaudeCredentials,
  resolveClaudeCredentialsPath
} from '../claudeUsage'
import type { UsageFetchContext } from '../types'

const NOW = 1_790_000_000_000

/** Trimmed from a live `GET /api/oauth/usage` on 2026-09-26 (Max 5x plan). */
const LIVE_BODY = {
  five_hour: { utilization: 9, resets_at: '2026-09-27T07:50:00.320451+00:00' },
  seven_day: { utilization: 73, resets_at: '2026-09-27T03:00:00.320471+00:00' },
  seven_day_opus: null,
  nimbus_quill: { utilization: 0, resets_at: null },
  extra_usage: { is_enabled: false, monthly_limit: null, used_credits: null },
  limits: [
    {
      kind: 'session',
      group: 'session',
      percent: 10,
      severity: 'normal',
      resets_at: '2026-09-27T07:49:59.748445+00:00',
      scope: null,
      is_active: false
    },
    {
      kind: 'weekly_all',
      group: 'weekly',
      percent: 73,
      severity: 'normal',
      resets_at: '2026-09-27T02:59:59.748465+00:00',
      scope: null,
      is_active: false
    },
    {
      kind: 'weekly_scoped',
      group: 'weekly',
      percent: 95,
      severity: 'critical',
      resets_at: '2026-09-27T02:59:59.748626+00:00',
      scope: { model: { id: null, display_name: 'Fable' }, surface: null },
      is_active: true
    }
  ]
}

function ctx(overrides: Partial<UsageFetchContext> = {}): UsageFetchContext {
  return {
    now: NOW,
    env: {},
    homeDir: '/home/u',
    platform: 'linux',
    fetch: vi.fn(),
    getSecret: () => '',
    log: () => {},
    ...overrides
  }
}

describe('parseClaudeUsage', () => {
  it('prefers limits[] and keeps the model-scoped weekly window with its active flag', () => {
    const { windows, credits } = parseClaudeUsage(LIVE_BODY)
    expect(windows.map((w) => w.id)).toEqual(['session', 'weekly_all', 'weekly_scoped:fable'])
    expect(windows[0]).toMatchObject({ label: 'Session', percentUsed: 10, windowMinutes: 300 })
    expect(windows[1]).toMatchObject({ label: 'Weekly', percentUsed: 73, windowMinutes: 10080 })
    expect(windows[2]).toMatchObject({
      label: 'Weekly (Fable)',
      percentUsed: 95,
      model: 'fable',
      active: true
    })
    expect(windows[2].resetsAt).toBe(Date.parse('2026-09-27T02:59:59.748626+00:00'))
    expect(credits).toEqual([])
  })

  it('falls back to the legacy objects and drops untouched codename keys', () => {
    const { limits: _limits, ...legacy } = LIVE_BODY
    void _limits
    const { windows } = parseClaudeUsage(legacy)
    expect(windows.map((w) => w.id)).toEqual(['five_hour', 'seven_day'])
    expect(windows[0]).toMatchObject({ label: 'Session', percentUsed: 9 })
    expect(windows[1]).toMatchObject({ label: 'Weekly', percentUsed: 73 })
  })

  it('surfaces a touched model-specific legacy window but hides it at 0%', () => {
    const touched = parseClaudeUsage({
      five_hour: { utilization: 1, resets_at: '2026-09-27T07:50:00Z' },
      seven_day_opus: { utilization: 40, resets_at: '2026-09-27T03:00:00Z' }
    })
    expect(touched.windows.map((w) => w.label)).toEqual(['Session', 'Weekly (Opus)'])
    const untouched = parseClaudeUsage({
      five_hour: { utilization: 1, resets_at: '2026-09-27T07:50:00Z' },
      seven_day_opus: { utilization: 0, resets_at: '2026-09-27T03:00:00Z' }
    })
    expect(untouched.windows.map((w) => w.label)).toEqual(['Session'])
  })

  it('clamps percentages', () => {
    const { windows } = parseClaudeUsage({
      limits: [{ kind: 'session', group: 'session', percent: 140, resets_at: null }]
    })
    expect(windows[0].percentUsed).toBe(100)
    expect(windows[0].resetsAt).toBeNull()
  })

  describe('extra usage (amounts arrive in minor units)', () => {
    const extraOf = (extra_usage: unknown): unknown => parseClaudeUsage({ extra_usage }).credits

    /**
     * Live `extra_usage` from 2026-09-28 (Max 5x, $40 limit): usage credits are
     * switched on, but with no balance the API reports the feature disabled.
     */
    const LIVE_EXTRA_USAGE = {
      is_enabled: false,
      monthly_limit: 4000,
      used_credits: 0.0,
      utilization: 0.0,
      currency: 'USD',
      decimal_places: 2,
      disabled_reason: 'out_of_credits',
      user_disabled: false,
      spend_limit_reached: false,
      credits_ever_enabled: true,
      daily: null,
      weekly: null
    }

    it('shows nothing for the live out-of-credits response', () => {
      expect(extraOf(LIVE_EXTRA_USAGE)).toEqual([])
    })

    it('converts the live shape once enabled: 4000 at 2 decimal places is $40', () => {
      expect(extraOf({ ...LIVE_EXTRA_USAGE, is_enabled: true, disabled_reason: null })).toEqual([
        { label: 'Extra usage', balance: 40, total: 40, spent: 0, unit: 'usd', currency: 'USD' }
      ])
    })

    it('follows decimal_places, so a zero-decimal currency is not divided', () => {
      expect(
        extraOf({
          is_enabled: true,
          monthly_limit: 5000,
          used_credits: 1200,
          currency: 'JPY',
          decimal_places: 0
        })
      ).toEqual([
        {
          label: 'Extra usage',
          balance: 3800,
          total: 5000,
          spent: 1200,
          unit: 'usd',
          currency: 'JPY'
        }
      ])
    })

    it('falls back to 2 decimal places when decimal_places is missing or implausible', () => {
      for (const decimal_places of [undefined, -1, 2.5, 9, '2']) {
        expect(
          extraOf({ is_enabled: true, monthly_limit: 4000, used_credits: 0, decimal_places })
        ).toMatchObject([{ total: 40 }])
      }
    })

    it('converts a $100 limit sent as 10000 cents', () => {
      expect(
        extraOf({ is_enabled: true, monthly_limit: 10000, used_credits: 0, currency: 'USD' })
      ).toEqual([
        {
          label: 'Extra usage',
          balance: 100,
          total: 100,
          spent: 0,
          unit: 'usd',
          currency: 'USD'
        }
      ])
    })

    it('subtracts in cents so the balance stays exact', () => {
      // 4000 - 477 = 3523 cents = 35.23. Dividing first gives 40 - 4.77 = 35.230000000000004.
      expect(extraOf({ is_enabled: true, monthly_limit: 4000, used_credits: 477 })).toEqual([
        { label: 'Extra usage', balance: 35.23, total: 40, spent: 4.77, unit: 'usd' }
      ])
    })

    it('floors the balance at zero once spend passes the limit', () => {
      expect(extraOf({ is_enabled: true, monthly_limit: 4000, used_credits: 4500 })).toEqual([
        { label: 'Extra usage', balance: 0, total: 40, spent: 45, unit: 'usd' }
      ])
    })

    it('reads a null limit on an enabled account as unlimited', () => {
      expect(extraOf({ is_enabled: true, monthly_limit: null, used_credits: 1250 })).toEqual([
        {
          label: 'Extra usage',
          balance: null,
          total: null,
          spent: 12.5,
          unit: 'usd',
          unlimited: true
        }
      ])
    })

    it('upper-cases the currency code', () => {
      expect(
        extraOf({ is_enabled: true, monthly_limit: 5000, used_credits: 0, currency: 'eur' })
      ).toMatchObject([{ currency: 'EUR', total: 50 }])
    })

    it('shows nothing when extra usage is absent', () => {
      expect(extraOf(null)).toEqual([])
      expect(extraOf(undefined)).toEqual([])
    })
  })

  it('tolerates garbage', () => {
    expect(parseClaudeUsage(null)).toEqual({ windows: [], credits: [] })
    expect(parseClaudeUsage('nope')).toEqual({ windows: [], credits: [] })
    expect(parseClaudeUsage({ limits: [null, 4, {}] })).toEqual({ windows: [], credits: [] })
  })
})

describe('credentials', () => {
  it('resolves the config dir from CLAUDE_CONFIG_DIR and scopes the keychain name', () => {
    expect(resolveClaudeCredentialsPath({}, '/home/u')).toMatch(
      /[/\\]home[/\\]u[/\\]\.claude[/\\]\.credentials\.json$/
    )
    expect(resolveClaudeCredentialsPath({ CLAUDE_CONFIG_DIR: '/cfg' }, '/home/u')).toMatch(
      /^[/\\]cfg[/\\]\.credentials\.json$/
    )
    expect(claudeKeychainServiceNames({})).toEqual(['Claude Code-credentials'])
    const scoped = claudeKeychainServiceNames({ CLAUDE_CONFIG_DIR: '/cfg' })
    expect(scoped).toHaveLength(2)
    expect(scoped[0]).toMatch(/^Claude Code-credentials-[0-9a-f]{8}$/)
    expect(scoped[1]).toBe('Claude Code-credentials')
  })

  it('reads the credentials file on non-mac platforms', async () => {
    const creds = await readClaudeCredentials(ctx(), {
      readFile: async () =>
        JSON.stringify({
          claudeAiOauth: {
            accessToken: 'tok',
            subscriptionType: 'max',
            rateLimitTier: 'default_claude_max_5x'
          }
        }),
      readKeychain: async () => {
        throw new Error('should not be called')
      }
    })
    expect(creds).toEqual({
      accessToken: 'tok',
      subscriptionType: 'max',
      rateLimitTier: 'default_claude_max_5x'
    })
    expect(describeClaudePlan(creds!)).toBe('Max (5x)')
  })

  it('falls back from a missing keychain item to the file on macOS', async () => {
    const readKeychain = vi.fn(async () => {
      throw new Error('could not be found')
    })
    const creds = await readClaudeCredentials(ctx({ platform: 'darwin' }), {
      readFile: async () => JSON.stringify({ claudeAiOauth: { accessToken: 'file-tok' } }),
      readKeychain
    })
    expect(readKeychain).toHaveBeenCalledTimes(1)
    expect(creds?.accessToken).toBe('file-tok')
  })

  it('returns null when nothing is on disk', async () => {
    const creds = await readClaudeCredentials(ctx(), {
      readFile: async () => {
        throw new Error('ENOENT')
      },
      readKeychain: async () => ''
    })
    expect(creds).toBeNull()
  })
})

describe('createClaudeUsageFetcher', () => {
  const readers = {
    readFile: async () =>
      JSON.stringify({ claudeAiOauth: { accessToken: 'tok', subscriptionType: 'pro' } }),
    readKeychain: async () => ''
  }

  it('reports signed out without touching the network when no credentials exist', async () => {
    const fetch = vi.fn()
    const fetcher = createClaudeUsageFetcher({
      userAgent: async () => 'claude-code/test',
      readers: {
        readFile: async () => {
          throw new Error('ENOENT')
        },
        readKeychain: async () => ''
      }
    })
    const snap = await fetcher.fetch(ctx({ fetch }))
    expect(snap.signedOut).toBe(true)
    expect(snap.available).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('sends the OAuth headers and normalizes the live body', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(LIVE_BODY), { status: 200 }))
    const fetcher = createClaudeUsageFetcher({
      userAgent: async () => 'claude-code/2.1.281',
      readers
    })
    const snap = await fetcher.fetch(ctx({ fetch: fetch as unknown as typeof globalThis.fetch }))
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.anthropic.com/api/oauth/usage')
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer tok',
      'anthropic-beta': 'oauth-2025-04-20',
      'User-Agent': 'claude-code/2.1.281'
    })
    expect(snap).toMatchObject({
      brand: 'claude',
      available: true,
      limitsAvailable: true,
      planName: 'Pro',
      source: 'oauth-api',
      statusUrl: 'https://status.anthropic.com',
      updatedAt: NOW
    })
    expect(snap.windows).toHaveLength(3)
  })

  it('maps 401 to a signed-out error snapshot', async () => {
    const fetch = vi.fn(async () => new Response('{}', { status: 401 }))
    const fetcher = createClaudeUsageFetcher({ userAgent: async () => 'ua', readers })
    const snap = await fetcher.fetch(ctx({ fetch: fetch as unknown as typeof globalThis.fetch }))
    expect(snap.available).toBe(false)
    expect(snap.signedOut).toBe(true)
    expect(snap.error).toMatch(/claude auth login/)
    expect(snap.planName).toBe('Pro')
  })

  describe('expired access token', () => {
    const readersWith = (oauth: Record<string, unknown>): typeof readers => ({
      readFile: async () =>
        JSON.stringify({
          claudeAiOauth: { accessToken: 'tok', subscriptionType: 'pro', ...oauth }
        }),
      readKeychain: async () => ''
    })

    it('waits for the CLI to refresh instead of reporting a sign-out', async () => {
      const fetch = vi.fn()
      const fetcher = createClaudeUsageFetcher({
        userAgent: async () => 'ua',
        readers: readersWith({
          expiresAt: NOW - 1000,
          refreshToken: 'r',
          refreshTokenExpiresAt: NOW + 86_400_000
        })
      })
      const snap = await fetcher.fetch(ctx({ fetch }))
      expect(fetch).not.toHaveBeenCalled()
      expect(snap.signedOut).toBeUndefined()
      expect(snap.notStarted).toBe(true)
      expect(snap.planName).toBe('Pro')
    })

    it('still fetches while the token is valid', async () => {
      const fetch = vi.fn(async () => new Response(JSON.stringify(LIVE_BODY), { status: 200 }))
      const fetcher = createClaudeUsageFetcher({
        userAgent: async () => 'ua',
        readers: readersWith({ expiresAt: NOW + 3_600_000, refreshToken: 'r' })
      })
      const snap = await fetcher.fetch(ctx({ fetch: fetch as unknown as typeof globalThis.fetch }))
      expect(fetch).toHaveBeenCalledOnce()
      expect(snap.available).toBe(true)
    })

    it('reports signed out once the refresh token has expired too', async () => {
      const fetch = vi.fn(async () => new Response('{}', { status: 401 }))
      const fetcher = createClaudeUsageFetcher({
        userAgent: async () => 'ua',
        readers: readersWith({
          expiresAt: NOW - 1000,
          refreshToken: 'r',
          refreshTokenExpiresAt: NOW - 1000
        })
      })
      const snap = await fetcher.fetch(ctx({ fetch: fetch as unknown as typeof globalThis.fetch }))
      expect(snap.signedOut).toBe(true)
    })
  })
})
