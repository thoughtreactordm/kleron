import { describe, expect, it } from 'vitest'
import {
  compactCredit,
  compactWindowLabel,
  formatCredit,
  formatMoney,
  headlineWindows,
  sessionWindowFor,
  windowsAsOf,
  windowsForModel,
  type ProviderUsageWindow
} from '../providerUsage'

const HOUR = 60
const WEEK = 7 * 24 * 60

function win(
  id: string,
  percentUsed: number,
  windowMinutes: number | null,
  extra: Partial<ProviderUsageWindow> = {}
): ProviderUsageWindow {
  return { id, label: id, percentUsed, resetsAt: null, windowMinutes, ...extra }
}

describe('sessionWindowFor', () => {
  it('returns null when there are no windows', () => {
    expect(sessionWindowFor([])).toBeNull()
    expect(sessionWindowFor(null)).toBeNull()
  })

  it('Claude: shows the 5-hour session even when a weekly cap is fuller', () => {
    const windows = [win('seven_day', 90, WEEK, { active: true }), win('five_hour', 12, 5 * HOUR)]
    expect(sessionWindowFor(windows, 'claude-sonnet-5')?.id).toBe('five_hour')
  })

  it("Claude: a model-scoped weekly cap doesn't displace the session for that model", () => {
    const windows = [
      win('five_hour', 20, 5 * HOUR),
      win('seven_day', 40, WEEK),
      win('seven_day:opus', 70, WEEK, { model: 'opus', active: true })
    ]
    expect(sessionWindowFor(windows, 'claude-opus-5-5')?.id).toBe('five_hour')
  })

  it('Codex: shows the shorter primary window over the secondary', () => {
    const windows = [win('secondary', 55, WEEK), win('primary', 30, 5 * HOUR)]
    expect(sessionWindowFor(windows)?.id).toBe('primary')
  })

  it("Antigravity: per-model quotas show the conversation's model", () => {
    const windows = [
      win('gemini-3.8-pro', 80, null, { model: 'gemini-3.8-pro' }),
      win('gemini-3.8-flash', 10, null, { model: 'gemini-3.8-flash' })
    ]
    expect(sessionWindowFor(windows, 'gemini-3.8-flash')?.id).toBe('gemini-3.8-flash')
  })

  it('Antigravity: falls back to the most pressured model when none matches', () => {
    const windows = [
      win('a', 10, null, { model: 'model-a' }),
      win('b', 60, null, { model: 'model-b' })
    ]
    expect(sessionWindowFor(windows, 'something-else')?.id).toBe('b')
    expect(sessionWindowFor(windows)?.id).toBe('b')
  })

  it('Cursor: a single monthly window is the session', () => {
    expect(sessionWindowFor([win('monthly', 45, 30 * 24 * HOUR)])?.id).toBe('monthly')
  })

  it('prefers a known window length over an unknown one', () => {
    const windows = [win('limit', 90, null), win('daily', 5, 24 * HOUR)]
    expect(sessionWindowFor(windows)?.id).toBe('daily')
  })
})

// Antigravity's RetrieveUserQuotaSummary: pools with a 5-hour and/or weekly bucket.
// Two pools are Gemini, so the pool is picked by the most specific model name.
// The last entries come from each pool's displayName, as a low-scoring fallback.
const gemini = { pool: 'Gemini Models', appliesTo: ['gemini-flash', 'gemini-pro', 'gemini'] }
const argon = { pool: 'Gemini 4 Argon', appliesTo: ['gemini-4-argon'] }
const thirdParty = {
  pool: 'Claude and GPT models',
  appliesTo: ['claude-opus', 'claude-sonnet', 'gpt-oss', 'claude', 'gpt']
}
const pools = [
  win('gemini-weekly', 61, WEEK, gemini),
  win('gemini-5h', 8, 5 * HOUR, gemini),
  win('3p-weekly', 0, WEEK, thirdParty),
  win('3p-5h', 0, 5 * HOUR, thirdParty)
]
const poolsWithArgon = [win('argon-weekly', 45, WEEK, argon), ...pools]

describe('windowsForModel', () => {
  it("narrows pooled windows to the model's pool", () => {
    expect(windowsForModel(pools, 'gemini-3.8-flash-high').map((w) => w.id)).toEqual([
      'gemini-weekly',
      'gemini-5h'
    ])
    expect(windowsForModel(pools, 'gpt-oss-120b-medium').map((w) => w.id)).toEqual([
      '3p-weekly',
      '3p-5h'
    ])
  })

  it('keeps a second Gemini pool out of the other Gemini models', () => {
    expect(windowsForModel(poolsWithArgon, 'gemini-3.8-flash-low').map((w) => w.id)).toEqual([
      'gemini-weekly',
      'gemini-5h'
    ])
    expect(windowsForModel(poolsWithArgon, 'gemini-4-argon-high').map((w) => w.id)).toEqual([
      'argon-weekly'
    ])
    expect(windowsForModel(poolsWithArgon, 'Gemini 3.1 Pro (High)').map((w) => w.id)).toEqual([
      'gemini-weekly',
      'gemini-5h'
    ])
  })

  it("falls back to a pool's family name for a model its list omits", () => {
    expect(windowsForModel(poolsWithArgon, 'gemini-4-hydrogen-high').map((w) => w.id)).toEqual([
      'gemini-weekly',
      'gemini-5h'
    ])
    // The bare `gemini` fallback scores 1, below Argon's full name.
    expect(windowsForModel(poolsWithArgon, 'gemini-4-argon-low').map((w) => w.id)).toEqual([
      'argon-weekly'
    ])
    expect(windowsForModel(poolsWithArgon, 'claude-opus-5-5-high').map((w) => w.id)).toEqual([
      '3p-weekly',
      '3p-5h'
    ])
  })

  it('accepts a brand-prefixed agent id', () => {
    expect(windowsForModel(pools, 'antigravity:claude-sonnet-4-6').map((w) => w.id)).toEqual([
      '3p-weekly',
      '3p-5h'
    ])
  })

  it('strips only the brand prefix from an id with a second colon', () => {
    expect(
      windowsForModel(pools, 'antigravity:gemini-3.8-flash-high:thinking').map((w) => w.id)
    ).toEqual(['gemini-weekly', 'gemini-5h'])
  })

  it('returns every window with no model, or a model no pool claims', () => {
    expect(windowsForModel(pools)).toHaveLength(4)
    expect(windowsForModel(pools, 'mystery-model')).toHaveLength(4)
  })

  it('leaves providers without pools untouched', () => {
    const windows = [win('five_hour', 10, 5 * HOUR), win('seven_day', 20, WEEK)]
    expect(windowsForModel(windows, 'claude-opus-5-5')).toHaveLength(2)
  })
})

describe('sessionWindowFor with pools', () => {
  it("shows the 5-hour bucket of the chat's own pool", () => {
    expect(sessionWindowFor(pools, 'gemini-3.8-flash-high')?.id).toBe('gemini-5h')
    expect(sessionWindowFor(pools, 'claude-opus-4-6')?.id).toBe('3p-5h')
  })

  it("a Flash chat's session chip ignores the Argon pool's weekly cap", () => {
    expect(sessionWindowFor(poolsWithArgon, 'antigravity:gemini-3.8-flash-low')?.id).toBe(
      'gemini-5h'
    )
    expect(sessionWindowFor(poolsWithArgon, 'gemini-4-argon-high')?.id).toBe('argon-weekly')
  })
})

describe('windowsAsOf', () => {
  // Seen live: Antigravity still reported the 5-hour pool at 0 remaining with a
  // reset time in the past, after the quota had refreshed.
  const now = Date.parse('2026-09-28T02:41:54Z')
  const past = Date.parse('2026-09-28T02:40:01Z')
  const future = Date.parse('2026-10-01T11:58:44Z')

  it('shows a window whose reset time has passed as reset', () => {
    const [w] = windowsAsOf([win('gemini-5h', 100, 5 * HOUR, { resetsAt: past })], now)
    expect(w.percentUsed).toBe(0)
    expect(w.resetsAt).toBeNull()
  })

  it('leaves windows that have not reset yet, or have no reset time, alone', () => {
    const windows = [
      win('gemini-weekly', 77, WEEK, { resetsAt: future }),
      win('credits-window', 40, null)
    ]
    expect(windowsAsOf(windows, now)).toEqual(windows)
  })
})

describe('formatMoney', () => {
  it('shows cents under 100 and whole grouped units from 100 up', () => {
    expect(formatMoney(0, 'USD', 'en-US')).toBe('$0.00')
    expect(formatMoney(27.45, 'USD', 'en-US')).toBe('$27.45')
    expect(formatMoney(100, 'USD', 'en-US')).toBe('$100')
    expect(formatMoney(12345.6, 'USD', 'en-US')).toBe('$12,346')
  })

  it('uses the given currency, case-insensitively', () => {
    expect(formatMoney(50, 'eur', 'en-US')).toBe('€50.00')
  })

  it("uses the currency's own decimals under 100", () => {
    expect(formatMoney(50, 'JPY', 'en-US')).toBe('¥50')
    expect(formatMoney(5000, 'JPY', 'en-US')).toBe('¥5,000')
  })

  it('falls back to the number and code for a malformed code', () => {
    expect(formatMoney(5, 'DOLLARS', 'en-US')).toBe('5.00 DOLLARS')
  })
})

describe('formatCredit', () => {
  const extra = { label: 'Extra usage', unit: 'usd' as const }

  it('shows metered spend as spent of the limit', () => {
    expect(formatCredit({ ...extra, balance: 100, total: 100, spent: 0 }, 'en-US')).toBe(
      '$0.00 spent of $100'
    )
    expect(formatCredit({ ...extra, balance: 27.45, total: 40, spent: 12.55 }, 'en-US')).toBe(
      '$12.55 spent of $40.00'
    )
  })

  it('shows unlimited spend with the amount spent', () => {
    expect(
      formatCredit({ ...extra, balance: null, total: null, spent: 12.5, unlimited: true }, 'en-US')
    ).toBe('$12.50 spent · unlimited')
  })

  it('keeps balance-left wording for prepaid credits', () => {
    expect(formatCredit({ label: 'Credits', unit: 'usd', balance: 37.5, total: 50 }, 'en-US')).toBe(
      '$37.50 of $50.00'
    )
    expect(
      formatCredit({ label: 'Requests', unit: 'requests', balance: 1200, total: 1500 }, 'en-US')
    ).toBe('1,200 requests of 1,500')
    expect(formatCredit({ label: 'Credits', unit: 'credits', balance: null }, 'en-US')).toBe('—')
    expect(
      formatCredit({ label: 'Credits', unit: 'credits', balance: null, unlimited: true }, 'en-US')
    ).toBe('unlimited')
  })
})

describe('compactWindowLabel', () => {
  it('tags windows by length, falling back to the label', () => {
    expect(compactWindowLabel({ label: 'Session', windowMinutes: 5 * HOUR })).toBe('5h')
    expect(compactWindowLabel({ label: 'Weekly', windowMinutes: WEEK })).toBe('7d')
    expect(compactWindowLabel({ label: 'Gemini', windowMinutes: null })).toBe('Gemini')
  })
})

describe('headlineWindows', () => {
  const win = (id: string, minutes: number | null, pct: number): ProviderUsageWindow => ({
    id,
    label: id,
    percentUsed: pct,
    resetsAt: null,
    windowMinutes: minutes
  })

  it('picks the session and the most pressured longer window', () => {
    const session = win('five_hour', 5 * HOUR, 30)
    const opus = win('seven_day_opus', WEEK, 70)
    const { session: s, long } = headlineWindows([session, win('seven_day', WEEK, 20), opus])
    expect(s).toBe(session)
    expect(long).toBe(opus)
  })

  it('has no long window when every window is per-model', () => {
    const { session, long } = headlineWindows([win('a', null, 10), win('b', null, 60)])
    expect(session?.id).toBe('b')
    expect(long).toBeNull()
  })
})

describe('compactCredit', () => {
  it('shows the balance left, coloured by how much of the total is gone', () => {
    expect(
      compactCredit({ label: 'Credits', unit: 'usd', balance: 2.5, total: 10 }, 'en-US')
    ).toEqual({ text: '$2.50 left', percentUsed: 75 })
  })

  it('shows spend on a metered cap and compacts non-money units', () => {
    expect(
      compactCredit({ label: 'Extra', unit: 'usd', balance: null, spent: 12.5, total: 50 }, 'en-US')
    ).toEqual({ text: '$12.50 spent', percentUsed: 25 })
    expect(
      compactCredit({ label: 'Plan credits', unit: 'credits', balance: 1234 }, 'en-US')
    ).toEqual({ text: '1.2K credits left', percentUsed: null })
  })

  it('returns null when there is no balance to show', () => {
    expect(compactCredit({ label: 'Credits', unit: 'usd', balance: null }, 'en-US')).toBeNull()
  })
})
