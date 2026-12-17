import { describe, expect, it, vi } from 'vitest'
import { windowsAsOf, windowsForModel, headlineWindows } from '@shared/providerUsage'
import {
  AGY_USAGE_ARGV,
  AGY_USAGE_SIGNED_OUT,
  createAntigravityUsageFetcher,
  isAgyUsageUnsupported,
  parseAgyUsage,
  parseAgyUsageJson,
  type AgyCommandOutcome,
  type AgyUsageGate
} from '../antigravityUsage'
import type { UsageFetchContext } from '../types'

const NOW = Date.parse('2026-12-11T03:05:00Z')

/** Trimmed from live `agy usage --json` on agy 1.5.28 (2026-12-10). */
const USAGE_REPLY = {
  conversation_id: '',
  status: 'SUCCESS',
  response:
    'Gemini Models\tWeekly Limit Remaining\t73%\t2026-12-15T01:04:08Z\nGemini Models\tFive Hour Limit Remaining\t92%\t2026-12-11T05:04:52Z\nClaude and GPT models\tWeekly Limit Remaining\t50%\t2026-12-17T21:58:09Z\nClaude and GPT models\tFive Hour Limit Remaining\t100%\t\n',
  duration_seconds: 0,
  num_turns: 0,
  usage: {
    input_tokens: 0,
    output_tokens: 0,
    thinking_tokens: 0,
    cache_read_tokens: 0,
    total_tokens: 0
  },
  command: {
    name: 'usage',
    data: {
      description: 'Within each group, models share a weekly limit and a 5-hour limit.',
      groups: [
        {
          name: 'Gemini Models',
          description:
            'Models within this group: Gemini 4 Neon, Gemini 4 Carbon, Gemini 4 Hydrogen, Orchestrator (Neon)',
          buckets: [
            {
              id: 'gemini-weekly',
              name: 'Weekly Limit Remaining',
              window: 'weekly',
              remaining_fraction: 0.727949321269989,
              reset_time: '2026-12-15T01:04:08Z'
            },
            {
              id: 'gemini-5h',
              name: 'Five Hour Limit Remaining',
              window: '5h',
              remaining_fraction: 0.9180618524551392,
              reset_time: '2026-12-11T05:04:52Z'
            }
          ]
        },
        {
          name: 'Claude and GPT models',
          description: 'Models within this group: Claude Opus 5.5, Claude Sonnet 5.5',
          buckets: [
            {
              id: '3p-weekly',
              name: 'Weekly Limit Remaining',
              window: 'weekly',
              remaining_fraction: 0.5,
              reset_time: '2026-12-17T21:58:09Z'
            },
            {
              id: '3p-5h',
              name: 'Five Hour Limit Remaining',
              window: '5h',
              remaining_fraction: 1
            }
          ]
        }
      ]
    }
  }
}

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
  reply?: AgyCommandOutcome
): {
  fetcher: ReturnType<typeof createAntigravityUsageFetcher>
  runCommand: ReturnType<typeof vi.fn>
} {
  const runCommand = vi.fn(
    async (): Promise<AgyCommandOutcome> =>
      reply ?? { ok: false, exitCode: 1, stdout: '', stderr: '' }
  )
  return { fetcher: createAntigravityUsageFetcher({ gate: () => gate, runCommand }), runCommand }
}

describe('parseAgyUsage', () => {
  it('maps each bucket to a pooled session or weekly window', () => {
    const windows = parseAgyUsage(USAGE_REPLY)
    expect(windows).not.toBeNull()
    expect(windows).toHaveLength(4)

    const byId = Object.fromEntries(windows!.map((w) => [w.id, w]))
    expect(byId['gemini-5h']).toMatchObject({
      label: 'Session',
      subtitle: 'Gemini Models · 5-hour window',
      pool: 'Gemini Models',
      windowMinutes: 300,
      resetsAt: Date.parse('2026-12-11T05:04:52Z')
    })
    expect(byId['gemini-5h'].percentUsed).toBeCloseTo(8.19, 1)

    expect(byId['gemini-weekly']).toMatchObject({
      label: 'Weekly',
      subtitle: 'Gemini Models · 7-day window',
      pool: 'Gemini Models',
      windowMinutes: 10_080,
      resetsAt: Date.parse('2026-12-15T01:04:08Z')
    })
    expect(byId['gemini-weekly'].percentUsed).toBeCloseTo(27.21, 1)

    // Omitted reset_time on an untouched 100%-remaining bucket becomes null reset and 0% used.
    expect(byId['3p-5h']).toMatchObject({
      label: 'Session',
      pool: 'Claude and GPT models',
      percentUsed: 0,
      resetsAt: null
    })
    expect(byId['3p-weekly']).toMatchObject({
      label: 'Weekly',
      pool: 'Claude and GPT models',
      percentUsed: 50,
      resetsAt: Date.parse('2026-12-17T21:58:09Z')
    })
  })

  it('treats epoch-0 reset_time as an unused bucket with no pending reset', () => {
    const reply = {
      command: {
        name: 'usage',
        data: {
          groups: [
            {
              name: 'Claude and GPT models',
              buckets: [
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
    const windows = parseAgyUsage(reply)!
    expect(windows[0]).toMatchObject({ id: '3p-5h', percentUsed: 0, resetsAt: null })
    expect(windowsAsOf(windows, NOW)[0].resetsAt).toBeNull()
  })

  it('scopes model windows to the matching pool and headlines the Gemini pool', () => {
    const windows = parseAgyUsage(USAGE_REPLY)!
    expect(windowsForModel(windows, 'gemini-4-neon').map((w) => w.id)).toEqual([
      'gemini-weekly',
      'gemini-5h'
    ])
    expect(windowsForModel(windows, 'claude-opus-5-5').map((w) => w.id)).toEqual([
      '3p-weekly',
      '3p-5h'
    ])
    // The fuller Claude and GPT weekly cap must not stand in for the Gemini one.
    const headline = headlineWindows(windows)
    expect([headline.session?.id, headline.long?.id]).toEqual(['gemini-5h', 'gemini-weekly'])
  })

  it('flags the Gemini pool as primary even when it is not listed first', () => {
    const groups = USAGE_REPLY.command.data.groups
    const reply = {
      command: { name: 'usage', data: { groups: [groups[1], groups[0]] } }
    }
    const primary = parseAgyUsage(reply)!
      .filter((w) => w.primary)
      .map((w) => w.id)
    expect(primary.sort()).toEqual(['gemini-5h', 'gemini-weekly'])
  })

  it('returns null for unrecognised payloads instead of fabricating 0%', () => {
    expect(parseAgyUsage(null)).toBeNull()
    expect(parseAgyUsage({})).toBeNull()
    expect(parseAgyUsage({ command: { name: 'other', data: { groups: [] } } })).toBeNull()
  })
})

describe('parseAgyUsageJson', () => {
  it('ignores stray log lines printed before the JSON object', () => {
    const parsed = parseAgyUsageJson(`I1210 starting...\n${JSON.stringify(USAGE_REPLY)}\n`)
    expect(parseAgyUsage(parsed)).toHaveLength(4)
  })
})

describe('createAntigravityUsageFetcher', () => {
  it('never runs agy when off, not installed, or on API key / Vertex', async () => {
    for (const gate of ['off', 'not-installed', 'api-key', 'vertex'] as const) {
      const { fetcher, runCommand } = fetcherWith(gate, ok(USAGE_REPLY))
      const snap = await fetcher.fetch(ctx())
      expect(runCommand).not.toHaveBeenCalled()
      if (gate === 'off' || gate === 'not-installed') {
        expect(snap.available).toBe(false)
        expect(snap.error).toBeTruthy()
      } else {
        expect(snap.available).toBe(true)
        expect(snap.unmetered).toBe(true)
        expect(snap.planName).toBe(gate === 'vertex' ? 'Vertex AI' : 'Gemini API key')
      }
    }
  })

  it('runs `agy usage --json` on a Google sign-in and returns parsed windows', async () => {
    const { fetcher, runCommand } = fetcherWith('google', ok(USAGE_REPLY))
    const snap = await fetcher.fetch(ctx())
    expect(runCommand).toHaveBeenCalledTimes(1)
    expect(runCommand).toHaveBeenCalledWith(AGY_USAGE_ARGV)
    expect(snap.available).toBe(true)
    expect(snap.source).toBe('cli-command')
    expect(snap.windows).toHaveLength(4)
  })

  it('marks the snapshot signedOut when agy reports an auth error', async () => {
    const { fetcher } = fetcherWith('google', {
      ok: false,
      exitCode: 1,
      stdout: '',
      stderr: 'Authentication required: please run `agy login`'
    })
    const snap = await fetcher.fetch(ctx())
    expect(snap.available).toBe(false)
    expect(snap.signedOut).toBe(true)
    expect(snap.error).toBe(AGY_USAGE_SIGNED_OUT)
  })

  it('refuses further runs for the session if agy ever executes an agent turn', async () => {
    const { fetcher, runCommand } = fetcherWith(
      'google',
      ok({ status: 'SUCCESS', num_turns: 1, response: 'hi' })
    )
    const first = await fetcher.fetch(ctx())
    expect(first.available).toBe(false)
    expect(first.error).toContain('agent turn')
    const second = await fetcher.fetch(ctx())
    expect(second.available).toBe(false)
    expect(runCommand).toHaveBeenCalledTimes(1)
  })

  it('reports timeouts, missing binary, and unrecognised JSON cleanly', async () => {
    const timedOut = await fetcherWith('google', {
      ok: false,
      timedOut: true,
      stdout: '',
      stderr: ''
    }).fetcher.fetch(ctx())
    expect(timedOut.error).toContain('timed out')

    const missing = await fetcherWith('google', {
      ok: false,
      notInstalled: true,
      stdout: '',
      stderr: ''
    }).fetcher.fetch(ctx())
    expect(missing.error).toContain('not found')

    const weird = await fetcherWith(
      'google',
      ok({ status: 'SUCCESS', num_turns: 0 })
    ).fetcher.fetch(ctx())
    expect(weird.error).toContain('unrecognised format')
  })

  it('maps an agy without the usage subcommand to a stopped error (WS31-8)', async () => {
    // Captured live on agy 1.5.18: `agy usage --json` → exit 2.
    const { fetcher, runCommand } = fetcherWith('google', {
      ok: false,
      exitCode: 2,
      stdout: '',
      stderr:
        'Error: unexpected argument "usage".\nPrompts are read only from -p/--print, -i/--prompt-interactive, or stdin, so this argument would have been ignored.'
    })
    const first = await fetcher.fetch(ctx())
    expect(first.error).toContain('does not support `agy usage`')
    // Stopped for the session: the same bare exit 2 is not retried every poll.
    expect((await fetcher.fetch(ctx())).error).toContain('does not support `agy usage`')
    expect(runCommand).toHaveBeenCalledTimes(1)
  })

  it('only treats usage-naming unknown-command errors as unsupported (WS31-8)', () => {
    const fails = (stderr: string): boolean =>
      isAgyUsageUnsupported({ ok: false, exitCode: 2, stdout: '', stderr })
    expect(fails('Error: unexpected argument "usage".')).toBe(true)
    expect(fails("error: unrecognized subcommand 'usage'")).toBe(true)
    expect(fails("Error: unknown command 'usage'")).toBe(true)
    // An unrelated unknown command is a transient CLI failure, not proof the
    // `usage` subcommand is missing — polling must continue past it.
    expect(fails('Error: unknown command "modles"')).toBe(false)
    expect(fails('Error: unexpected argument "modles".')).toBe(false)
    expect(isAgyUsageUnsupported({ ok: true, stdout: '', stderr: 'unknown command "usage"' })).toBe(
      false
    )
  })

  it('keeps polling after an unrelated unknown-command failure (WS31-8)', async () => {
    const { fetcher, runCommand } = fetcherWith('google', {
      ok: false,
      exitCode: 2,
      stdout: '',
      stderr: 'Error: unknown command "modles"'
    })
    const first = await fetcher.fetch(ctx())
    expect(first.error).toContain('exited with code 2')
    expect(first.error).not.toContain('does not support `agy usage`')
    await fetcher.fetch(ctx())
    expect(runCommand).toHaveBeenCalledTimes(2)
  })
})
