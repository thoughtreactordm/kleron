import { describe, expect, it, vi } from 'vitest'
import {
  createKiroUsageFetcher,
  isKiroSignedOut,
  parseKiroUsage,
  type KiroUsageOutcome
} from '../kiroUsage'
import type { UsageFetchContext } from '../types'

const NOW = Date.UTC(2026, 9, 2, 3, 0, 0)

/** Captured from kiro-cli 2.27.0 on a free plan (2026-10-01). */
const FREE_PLAN = [
  'Estimated Usage | resets on 2026-11-01 | KIRO FREE',
  'Credits (4.31 of 50 covered in plan), 8.6%',
  'Manage your plan at https://app.kiro.dev/account/usage',
  ''
].join('\n')

function ctx(): UsageFetchContext {
  return {
    now: NOW,
    env: {},
    homeDir: '/home/user',
    platform: 'linux',
    fetch: vi.fn() as unknown as typeof globalThis.fetch,
    getSecret: () => '',
    log: () => {}
  }
}

function fetchWith(
  outcome: KiroUsageOutcome
): ReturnType<ReturnType<typeof createKiroUsageFetcher>['fetch']> {
  return createKiroUsageFetcher({ runUsageCommand: async () => outcome }).fetch(ctx())
}

describe('parseKiroUsage', () => {
  it('reads the plan, the allotment and its reset from free-plan output', () => {
    const parsed = parseKiroUsage(FREE_PLAN, NOW)!
    expect(parsed.planName).toBe('KIRO FREE')
    expect(parsed.windows).toEqual([
      expect.objectContaining({
        id: 'credits',
        percentUsed: 8.6,
        resetsAt: Date.UTC(2026, 10, 1),
        windowMinutes: 30 * 24 * 60
      })
    ])
    expect(parsed.credits).toEqual([
      { label: 'Plan credits', unit: 'credits', balance: 45.69, total: 50, spent: 4.31 }
    ])
  })

  it('strips terminal colour codes', () => {
    const coloured = FREE_PLAN.replace('KIRO FREE', '\x1b[1mKIRO FREE\x1b[0m').replace(
      '8.6%',
      '\x1b[32m8.6%\x1b[0m'
    )
    expect(parseKiroUsage(coloured, NOW)?.planName).toBe('KIRO FREE')
    expect(parseKiroUsage(coloured, NOW)?.windows[0].percentUsed).toBe(8.6)
  })

  it('derives the percent and a days-left reset when they are not printed', () => {
    const parsed = parseKiroUsage(
      'Credits (1,250 of 2,000 covered in plan)\nused (12 days left)',
      NOW
    )!
    expect(parsed.windows[0].percentUsed).toBe(62.5)
    expect(parsed.windows[0].resetsAt).toBe(NOW + 12 * 24 * 60 * 60 * 1000)
    expect(parsed.planName).toBeNull()
    expect(parsed.credits[0]).toMatchObject({ total: 2000, spent: 1250 })
  })

  it('returns null for output without a credit line rather than inventing 0%', () => {
    expect(parseKiroUsage('Estimated Usage | resets on 2026-11-01 | KIRO PRO', NOW)).toBeNull()
    expect(parseKiroUsage('', NOW)).toBeNull()
  })
})

describe('isKiroSignedOut', () => {
  it('recognises kiro-cli sign-in failures', () => {
    expect(isKiroSignedOut('You are not logged in, please log in with kiro-cli login')).toBe(true)
    expect(isKiroSignedOut('Your login session has expired. Please log in again using:')).toBe(true)
    expect(isKiroSignedOut(FREE_PLAN)).toBe(false)
  })
})

describe('createKiroUsageFetcher', () => {
  it('builds an available snapshot from kiro-cli output', async () => {
    const snap = await fetchWith({ ok: true, output: FREE_PLAN })
    expect(snap).toMatchObject({
      brand: 'kiro',
      available: true,
      limitsAvailable: true,
      planName: 'KIRO FREE',
      source: 'cli-command',
      error: null,
      updatedAt: NOW
    })
  })

  it('reports a sign-out even when kiro-cli exits non-zero', async () => {
    const snap = await fetchWith({
      ok: false,
      output: 'You are not logged in, please log in with kiro-cli login',
      message: 'kiro-cli /usage failed (1)'
    })
    expect(snap.signedOut).toBe(true)
    expect(snap.error).toMatch(/kiro-cli login/)
  })

  it('says how to install when kiro-cli is missing', async () => {
    const snap = await fetchWith({
      ok: false,
      notInstalled: true,
      output: '',
      message: 'kiro-cli /usage failed (ENOENT)'
    })
    expect(snap.available).toBe(false)
    expect(snap.error).toMatch(/not found/)
  })

  it('surfaces an unrecognised format as an error, not numbers', async () => {
    const snap = await fetchWith({ ok: true, output: 'Something new entirely' })
    expect(snap.available).toBe(false)
    expect(snap.windows).toEqual([])
    expect(snap.error).toMatch(/unrecognised format/)
  })
})
