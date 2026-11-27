import { describe, expect, it, vi } from 'vitest'
import { windowsAsOf, windowsForModel, headlineWindows } from '@shared/providerUsage'
import {
  AGY_CREDITS_ARGV,
  AGY_USAGE_ARGV,
  AGY_USAGE_SIGNED_OUT,
  createAntigravityUsageFetcher,
  parseAgyCredits,
  parseAgyPrintJson,
  parseAgyUsage,
  type AgyCommandOutcome,
  type AgyUsageGate
} from '../antigravityUsage'
import type { UsageFetchContext } from '../types'

const NOW = Date.parse('2026-11-27T23:15:00Z')

/** Trimmed from `agy -p "/usage" --output-format json` on agy 1.5.18, Google AI Pro (2026-11-27). */
const USAGE_REPLY = {
  conversation_id: '',
  status: 'SUCCESS',
  response: 'Gemini Models\tWeekly Limit Remaining\t97%\t2026-12-04T15:58:57Z\n…',
  duration_seconds: 0,
  num_turns: 0,
  usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 },
  command: {
    name: 'usage',
    data: {
      description: 'Within each group, models share a weekly limit and a 5-hour limit.',
      groups: [
        {
          name: 'Gemini Models',
          description:
            'Models within this group: Gemini 4 Neon, Gemini 4 Carbon, Gemini 4 Argon, Gemini 4 Hydrogen, Orchestrator (Neon), Gemini 3.8 Flash',
          buckets: [
            {
              id: 'gemini-weekly',
              name: 'Weekly Limit Remaining',
              window: 'weekly',
              remaining_fraction: 0.9667579531669617,
              reset_time: '2026-12-04T15:58:57Z'
            },
            {
              id: 'gemini-5h',
              name: 'Five Hour Limit Remaining',
              window: '5h',
              remaining_fraction: 0.8936311602592468,
              reset_time: '2026-11-28T01:58:57Z'
            }
          ]
        },
        {
          name: 'Claude and GPT models',
          description: 'Models within this group: Claude Opus 5.5, Claude Sonnet 5.5, GPT-OSS 120B',
          buckets: [
            {
              id: '3p-weekly',
              name: 'Weekly Limit Remaining',
              window: 'weekly',
              remaining_fraction: 1,
              reset_time: '1970-01-01T00:00:00Z'
            },
            {
              id: '3p-5h',
              name: 'Five Hour Limit Remaining',
              window: '5h',
              remaining_fraction: 1,
              reset_time: '1970-01-01T00:00:00Z'
            }
          ]
        }
      ]
    }
  }
}

const credits = (remaining: number): object => ({
  conversation_id: '',
  status: 'SUCCESS',
  num_turns: 0,
  command: {
    name: 'credits',
    data: { remaining_credits: remaining, upgrade_uri: 'https://antigravity.google/g1-upgrade' }
  }
})

const ok = (reply: unknown): AgyCommandOutcome => ({
  ok: true,
  stdout: `${JSON.stringify(reply)}\n`,
  stderr: ''
})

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

function fetcherWith(
  gate: AgyUsageGate,
  replies: Record<string, AgyCommandOutcome> = {}
): {
  fetcher: ReturnType<typeof createAntigravityUsageFetcher>
  runCommand: ReturnType<typeof vi.fn>
} {
  const runCommand = vi.fn(
    async (argv: readonly string[]): Promise<AgyCommandOutcome> =>
      replies[argv[1]] ?? { ok: false, exitCode: 1, stdout: '', stderr: '' }
  )
  return { fetcher: createAntigravityUsageFetcher({ gate: () => gate, runCommand }), runCommand }
}

describe('parseAgyUsage', () => {
  it('maps each bucket to a pooled session or weekly window', () => {
    const windows = parseAgyUsage(USAGE_REPLY)!
    const session = windows.find((w) => w.id === 'gemini-5h')!
    expect(session).toMatchObject({
      label: 'Session',
      subtitle: 'Gemini Models · 5-hour window',
      windowMinutes: 300,
      resetsAt: Date.parse('2026-11-28T01:58:57Z'),
      pool: 'Gemini Models'
    })
    expect(session.percentUsed).toBeCloseTo(10.64, 1)
    expect(session.appliesTo).toEqual(
      expect.arrayContaining(['gemini-4-neon', 'gemini-3-8-flash', 'orchestrator-neon', 'gemini'])
    )
    const weekly = windows.find((w) => w.id === 'gemini-weekly')!
    expect(weekly).toMatchObject({ label: 'Weekly', windowMinutes: 7 * 24 * 60 })
    expect(weekly.percentUsed).toBeCloseTo(3.32, 1)
  })

  it('reads a 1970 reset as an unused window with no reset pending', () => {
    const windows = parseAgyUsage(USAGE_REPLY)!
    const thirdParty = windows.filter((w) => w.pool === 'Claude and GPT models')
    expect(thirdParty).toHaveLength(2)
    for (const w of thirdParty) expect(w).toMatchObject({ percentUsed: 0, resetsAt: null })
    // A past reset would make windowsAsOf zero it and the bottom bar re-ask every tick.
    expect(windowsAsOf(thirdParty, NOW)).toEqual(thirdParty)
  })

  it("narrows to the chat model's pool and headlines Gemini's session and weekly", () => {
    const windows = parseAgyUsage(USAGE_REPLY)!
    const gemini = windowsForModel(windows, 'antigravity:gemini-3.8-flash-low')
    expect(gemini.map((w) => w.id).sort()).toEqual(['gemini-5h', 'gemini-weekly'])
    const claude = windowsForModel(windows, 'claude-opus-5-5-thinking')
    expect(claude.map((w) => w.id).sort()).toEqual(['3p-5h', '3p-weekly'])
    const { session, long } = headlineWindows(windows)
    expect([session?.id, long?.id]).toEqual(['gemini-5h', 'gemini-weekly'])
  })

  it('returns null for a reply that is not a /usage command', () => {
    expect(parseAgyUsage(null)).toBeNull()
    expect(parseAgyUsage({ status: 'SUCCESS', response: 'hi' })).toBeNull()
    expect(parseAgyUsage(credits(3))).toBeNull()
  })
})

describe('parseAgyCredits', () => {
  it('shows remaining AI credits only above zero', () => {
    expect(parseAgyCredits(credits(0))).toEqual([])
    expect(parseAgyCredits(credits(120))).toEqual([
      { label: 'AI credits', balance: 120, unit: 'credits' }
    ])
    expect(parseAgyCredits(USAGE_REPLY)).toEqual([])
  })
})

describe('parseAgyPrintJson', () => {
  it('finds the reply behind a stray log line', () => {
    expect(parseAgyPrintJson(`warming up\n${JSON.stringify(credits(1))}\n`)).toEqual(credits(1))
    expect(parseAgyPrintJson('')).toBeNull()
    expect(parseAgyPrintJson('not json')).toBeNull()
  })
})

describe('createAntigravityUsageFetcher', () => {
  it('reads windows and credits on a Google sign-in', async () => {
    const { fetcher, runCommand } = fetcherWith('google', {
      '/usage': ok(USAGE_REPLY),
      '/credits': ok(credits(42))
    })
    const snap = await fetcher.fetch(ctx())
    expect(runCommand.mock.calls.map(([argv]) => argv)).toEqual([AGY_USAGE_ARGV, AGY_CREDITS_ARGV])
    expect(snap).toMatchObject({
      brand: 'antigravity',
      available: true,
      limitsAvailable: true,
      source: 'cli-command',
      error: null,
      credits: [{ label: 'AI credits', balance: 42 }]
    })
    expect(snap.windows).toHaveLength(4)
    expect(fetcher.readsCliLogin).toBe(true)
  })

  it.each<[AgyUsageGate, string]>([
    ['api-key', 'Gemini API key'],
    ['vertex', 'Vertex AI']
  ])('never runs agy on a %s sign-in and shows no plan windows', async (gate, plan) => {
    const { fetcher, runCommand } = fetcherWith(gate)
    const snap = await fetcher.fetch(ctx())
    expect(runCommand).not.toHaveBeenCalled()
    expect(snap).toMatchObject({ unmetered: true, available: true, planName: plan, windows: [] })
  })

  it.each<AgyUsageGate>(['off', 'not-installed'])(
    'never runs agy when Antigravity is %s',
    async (gate) => {
      const { fetcher, runCommand } = fetcherWith(gate)
      const snap = await fetcher.fetch(ctx())
      expect(runCommand).not.toHaveBeenCalled()
      expect(snap.available).toBe(false)
      expect(snap.signedOut).toBeUndefined()
      expect(snap.error).toBeTruthy()
    }
  )

  it('reports a missing sign-in as signed out', async () => {
    const { fetcher } = fetcherWith('google', {
      '/usage': { ok: false, exitCode: 1, stdout: '', stderr: 'Error: not signed in\n' }
    })
    const snap = await fetcher.fetch(ctx())
    expect(snap).toMatchObject({ signedOut: true, error: AGY_USAGE_SIGNED_OUT })
  })

  it('treats a timeout or a non-zero exit as transient, not a sign-out', async () => {
    for (const outcome of [
      { ok: false, timedOut: true, stdout: '', stderr: '' },
      { ok: false, exitCode: 2, stdout: '', stderr: 'boom' }
    ] satisfies AgyCommandOutcome[]) {
      const { fetcher, runCommand } = fetcherWith('google', { '/usage': outcome })
      const snap = await fetcher.fetch(ctx())
      expect(snap.signedOut).toBeUndefined()
      expect(snap.available).toBe(false)
      expect(snap.error).toMatch(outcome.timedOut ? /timed out/ : /exited with code 2/)
      expect(runCommand).toHaveBeenCalledTimes(1)
    }
  })

  it('reports agy missing from PATH at spawn time', async () => {
    const { fetcher } = fetcherWith('google', {
      '/usage': { ok: false, notInstalled: true, stdout: '', stderr: '' }
    })
    expect((await fetcher.fetch(ctx())).error).toMatch(/`agy` was not found/)
  })

  it('keeps the windows when /credits fails', async () => {
    const { fetcher } = fetcherWith('google', { '/usage': ok(USAGE_REPLY) })
    const snap = await fetcher.fetch(ctx())
    expect(snap).toMatchObject({ available: true, credits: [], error: null })
    expect(snap.windows).toHaveLength(4)
  })

  it('stops for the session when agy answers /usage with an agent turn', async () => {
    const { fetcher, runCommand } = fetcherWith('google', {
      '/usage': ok({ status: 'SUCCESS', response: 'Here is…', num_turns: 1 })
    })
    expect((await fetcher.fetch(ctx())).error).toMatch(/agent turn/)
    expect((await fetcher.fetch(ctx())).error).toMatch(/agent turn/)
    expect(runCommand).toHaveBeenCalledTimes(1)
  })

  it('reports an unrecognised reply without inventing a 0%', async () => {
    const { fetcher } = fetcherWith('google', {
      '/usage': ok({ status: 'SUCCESS', num_turns: 0, command: { name: 'usage', data: {} } })
    })
    const snap = await fetcher.fetch(ctx())
    expect(snap.windows).toEqual([])
    expect(snap.error).toMatch(/unrecognised/)
  })
})
