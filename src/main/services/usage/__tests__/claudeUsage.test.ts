import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { CliCommandOutcome } from '../cliCommand'
import {
  CLAUDE_AUTH_STATUS_ARGV,
  CLAUDE_SIGNED_OUT,
  CLAUDE_USAGE_ARGV,
  createClaudeUsageFetcher,
  describeClaudePlan,
  findClaudePlanChange,
  parseClaudeResetTime,
  parseClaudeUsageText
} from '../claudeUsage'
import type { UsageFetchContext } from '../types'

// 2026-11-28T00:11:48Z = Nov 27, 7:11pm in New York (EST, UTC-5).
const NOW = Date.parse('2026-11-28T00:11:48Z')

/** `claude -p /usage`'s text on Claude Code 2.1.330, Max (5x) (2026-11-27). */
const USAGE_TEXT = [
  'You are currently using your subscription to power your Claude Code usage',
  '',
  'Current session: 64% used · resets Nov 27, 7:49pm (America/New_York)',
  'Current week (all models): 19% used · resets Nov 30, 4:59am (America/New_York)',
  'Current week (Fable): 0% used · resets Nov 30, 5am (America/New_York)',
  '',
  "What's contributing to your usage?",
  'Last 24h · 1264 requests · 32 sessions'
].join('\n')

const STATUS = {
  loggedIn: true,
  authMethod: 'claude.ai',
  apiProvider: 'firstParty',
  subscriptionType: 'max',
  planTier: 'max_5x'
}

const usageReply = (result = USAGE_TEXT, extra: object = {}): object => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  num_turns: 0,
  total_cost_usd: 0,
  local_command: 'usage',
  result,
  ...extra
})

const ok = (reply: unknown): CliCommandOutcome => ({
  ok: true,
  stdout: JSON.stringify(reply),
  stderr: ''
})

function ctx(): UsageFetchContext {
  return {
    now: NOW,
    env: {},
    homeDir: '/home/u',
    platform: 'linux',
    fetch: vi.fn() as unknown as typeof globalThis.fetch,
    getSecret: () => '',
    log: () => {}
  }
}

function fetcherWith(
  status: CliCommandOutcome,
  usage?: CliCommandOutcome,
  readFile: (path: string) => Promise<string> = async () => {
    throw new Error('ENOENT')
  }
): {
  fetcher: ReturnType<typeof createClaudeUsageFetcher>
  runCommand: ReturnType<typeof vi.fn<(argv: readonly string[]) => Promise<CliCommandOutcome>>>
} {
  const runCommand = vi.fn(async (argv: readonly string[]): Promise<CliCommandOutcome> =>
    argv[0] === 'auth' ? status : (usage ?? { ok: false, exitCode: 1, stdout: '', stderr: '' })
  )
  return { fetcher: createClaudeUsageFetcher({ runCommand, readFile }), runCommand }
}

describe('parseClaudeResetTime', () => {
  it('reads a month, day and time in the named zone', () => {
    expect(parseClaudeResetTime('Nov 27, 7:49pm', 'America/New_York', NOW)).toBe(
      Date.parse('2026-11-28T00:49:00Z')
    )
    expect(parseClaudeResetTime('Nov 30, 5am', 'America/New_York', NOW)).toBe(
      Date.parse('2026-11-30T10:00:00Z')
    )
    expect(parseClaudeResetTime('Nov 30, 12pm', 'Europe/Berlin', NOW)).toBe(
      Date.parse('2026-11-30T11:00:00Z')
    )
  })

  it('takes today for a bare time and the next year for a date already past', () => {
    expect(parseClaudeResetTime('9:15pm', 'America/New_York', NOW)).toBe(
      Date.parse('2026-11-28T02:15:00Z')
    )
    expect(parseClaudeResetTime('Jan 2, 5am', 'America/New_York', NOW)).toBe(
      Date.parse('2027-01-02T10:00:00Z')
    )
  })

  it('takes tomorrow for a bare time after midnight, and today for one just passed', () => {
    const lateEvening = Date.parse('2026-12-01T04:00:00Z')
    expect(parseClaudeResetTime('12:30am', 'America/New_York', lateEvening)).toBe(
      Date.parse('2026-12-01T05:30:00Z')
    )
    expect(parseClaudeResetTime('10:55pm', 'America/New_York', lateEvening)).toBe(
      Date.parse('2026-12-01T03:55:00Z')
    )
  })

  it('keeps a reset that passed just before New Year in the old year', () => {
    const justAfter = Date.parse('2027-01-01T05:01:00Z')
    expect(parseClaudeResetTime('Dec 31, 11:59pm', 'America/New_York', justAfter)).toBe(
      Date.parse('2027-01-01T04:59:00Z')
    )
  })

  it('crosses daylight saving correctly', () => {
    // EDT (UTC-4) in July.
    expect(parseClaudeResetTime('Jul 4, 2027, 9am', 'America/New_York', NOW)).toBe(
      Date.parse('2027-07-04T13:00:00Z')
    )
  })

  it('returns null for text or a zone it does not understand', () => {
    expect(parseClaudeResetTime('soon', 'America/New_York', NOW)).toBeNull()
    expect(parseClaudeResetTime('Nov 30, 5am', 'Mars/Olympus_Mons', NOW)).toBeNull()
  })
})

describe('parseClaudeUsageText', () => {
  it('maps the session, the week and a model-scoped week', () => {
    const windows = parseClaudeUsageText(USAGE_TEXT, NOW)
    expect(windows.map((w) => [w.id, w.label, w.percentUsed, w.windowMinutes])).toEqual([
      ['five_hour', 'Session', 64, 300],
      ['seven_day', 'Weekly', 19, 7 * 24 * 60],
      ['seven_day:fable', 'Weekly (Fable)', 0, 7 * 24 * 60]
    ])
    expect(windows[0].resetsAt).toBe(Date.parse('2026-11-28T00:49:00Z'))
    expect(windows[2]).toMatchObject({ model: 'fable', subtitle: '7-day window, Fable only' })
  })

  it('finds nothing in text without usage lines', () => {
    expect(parseClaudeUsageText('Unknown command: /usage', NOW)).toEqual([])
  })
})

describe('describeClaudePlan', () => {
  it('names the plan and its multiplier from auth status', () => {
    expect(describeClaudePlan({ subscriptionType: 'max', planTier: 'max_5x' })).toBe('Max (5x)')
    expect(describeClaudePlan({ subscriptionType: 'pro' })).toBe('Pro')
    expect(describeClaudePlan({})).toBeNull()
  })
})

describe('findClaudePlanChange', () => {
  const status = { ...STATUS, orgId: 'org-1' }
  const profile = (type: string, tier = 'default_claude_ai', org = 'org-1'): object => ({
    oauthAccount: {
      organizationUuid: org,
      organizationType: type,
      organizationRateLimitTier: tier
    }
  })

  it('names the new plan after a downgrade or a tier change', () => {
    expect(findClaudePlanChange(status, profile('claude_pro'))).toBe('Pro')
    expect(findClaudePlanChange(status, profile('claude_max', 'default_claude_max_20x'))).toBe(
      'Max (20x)'
    )
  })

  it('stays quiet when the plans match or the tier is unknown', () => {
    expect(findClaudePlanChange(status, profile('claude_max', 'default_claude_max_5x'))).toBeNull()
    expect(findClaudePlanChange(status, profile('claude_max'))).toBeNull()
  })

  it('stays quiet for another organization, an unknown plan or a missing profile', () => {
    expect(
      findClaudePlanChange(status, profile('claude_pro', 'default_claude_ai', 'org-2'))
    ).toBeNull()
    expect(findClaudePlanChange(STATUS, profile('claude_pro'))).toBeNull()
    expect(findClaudePlanChange(status, profile('something_new'))).toBeNull()
    expect(findClaudePlanChange(status, {})).toBeNull()
    expect(findClaudePlanChange(status, null)).toBeNull()
  })
})

describe('createClaudeUsageFetcher', () => {
  it('flags a changed plan from .claude.json and never opens the credentials file', async () => {
    const readFile = vi.fn<(path: string) => Promise<string>>(async () =>
      JSON.stringify({
        oauthAccount: { organizationUuid: 'org-1', organizationType: 'claude_pro' }
      })
    )
    const status = ok({ ...STATUS, orgId: 'org-1' })
    const { fetcher } = fetcherWith(status, ok(usageReply()), readFile)
    const snapshot = await fetcher.fetch(ctx())
    expect(snapshot).toMatchObject({ planName: 'Max (5x)', planChangedTo: 'Pro' })
    await fetcher.fetch({ ...ctx(), env: { CLAUDE_CONFIG_DIR: '/cfg' } })
    expect(readFile.mock.calls).toEqual([
      [join('/home/u', '.claude.json')],
      [join('/cfg', '.claude.json')]
    ])
  })

  it('still shows usage when .claude.json is missing or unreadable', async () => {
    for (const readFile of [undefined, async () => '{"oauthAccount":']) {
      const { fetcher } = fetcherWith(ok({ ...STATUS, orgId: 'org-1' }), ok(usageReply()), readFile)
      const snapshot = await fetcher.fetch(ctx())
      expect(snapshot.available).toBe(true)
      expect(snapshot.planChangedTo).toBeUndefined()
      expect(snapshot.error).toBeNull()
    }
  })

  it("reads the plan and windows from Claude Code's own commands", async () => {
    const { fetcher, runCommand } = fetcherWith(ok(STATUS), ok(usageReply()))
    const snap = await fetcher.fetch(ctx())
    expect(runCommand.mock.calls.map(([argv]) => argv)).toEqual([
      CLAUDE_AUTH_STATUS_ARGV,
      CLAUDE_USAGE_ARGV
    ])
    expect(CLAUDE_USAGE_ARGV).toContain('--no-session-persistence')
    expect(snap).toMatchObject({
      brand: 'claude',
      available: true,
      planName: 'Max (5x)',
      source: 'cli-command',
      error: null
    })
    expect(snap.windows).toHaveLength(3)
    expect(fetcher.readsCliLogin).toBe(true)
  })

  it('never reads a credential file or calls Anthropic itself', async () => {
    const context = ctx()
    const { fetcher } = fetcherWith(ok(STATUS), ok(usageReply()))
    await fetcher.fetch(context)
    expect(context.fetch).not.toHaveBeenCalled()
    expect(fetcher.checkSignedOut).toBeUndefined()
  })

  it('reports a signed-out Claude Code without running /usage', async () => {
    const { fetcher, runCommand } = fetcherWith(ok({ loggedIn: false }))
    const snap = await fetcher.fetch(ctx())
    expect(snap).toMatchObject({ signedOut: true, error: CLAUDE_SIGNED_OUT })
    expect(runCommand).toHaveBeenCalledTimes(1)
  })

  it('shows no plan windows on an API-key or cloud sign-in', async () => {
    const { fetcher, runCommand } = fetcherWith(
      ok({ loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty' })
    )
    const snap = await fetcher.fetch(ctx())
    expect(snap).toMatchObject({ available: true, unmetered: true, planName: 'API billing' })
    expect(runCommand).toHaveBeenCalledTimes(1)
  })

  it('treats a timeout or a failed exit as transient, not a sign-out', async () => {
    for (const usage of [
      { ok: false, timedOut: true, stdout: '', stderr: '' },
      { ok: false, exitCode: 2, stdout: '', stderr: 'boom' }
    ] satisfies CliCommandOutcome[]) {
      const { fetcher } = fetcherWith(ok(STATUS), usage)
      const snap = await fetcher.fetch(ctx())
      expect(snap.signedOut).toBeUndefined()
      expect(snap.planName).toBe('Max (5x)')
      expect(snap.error).toMatch(usage.timedOut ? /timed out/ : /exited with code 2/)
    }
  })

  it('reports claude missing from PATH', async () => {
    const { fetcher } = fetcherWith({ ok: false, notInstalled: true, stdout: '', stderr: '' })
    expect((await fetcher.fetch(ctx())).error).toMatch(/not found on your PATH/)
  })

  it('stops for the session when /usage ran as an agent turn', async () => {
    const turn = ok({ type: 'result', num_turns: 1, total_cost_usd: 0.01, result: 'Here…' })
    const { fetcher, runCommand } = fetcherWith(ok(STATUS), turn)
    expect((await fetcher.fetch(ctx())).error).toMatch(/agent turn/)
    expect((await fetcher.fetch(ctx())).error).toMatch(/agent turn/)
    expect(runCommand).toHaveBeenCalledTimes(2)
  })

  it('reports reworded output without inventing a 0%', async () => {
    const { fetcher } = fetcherWith(ok(STATUS), ok(usageReply('Usage: see claude.ai')))
    const snap = await fetcher.fetch(ctx())
    expect(snap.windows).toEqual([])
    expect(snap.error).toMatch(/unrecognised/)
  })

  it('reports a contributors-only reply and asks again at the next poll (WS31-8)', async () => {
    // Captured live on Claude Code 2.1.348 (counts scrubbed): no window lines.
    const contributors = [
      'You are currently using your subscription to power your Claude Code usage',
      '',
      "What's contributing to your usage?",
      'Approximate · sessions on this machine only · shares overlap',
      '',
      'Last 7d · 100 requests · 5 sessions',
      '  80%  Start fresh when you switch tasks · run /clear'
    ].join('\n')
    const { fetcher, runCommand } = fetcherWith(ok(STATUS), ok(usageReply(contributors)))
    const first = await fetcher.fetch(ctx())
    expect(first.error).toMatch(/without its plan limits/)
    expect(first.windows).toEqual([])
    // Not latched: the command costs no turn, so the next poll runs both commands again.
    await fetcher.fetch(ctx())
    expect(runCommand).toHaveBeenCalledTimes(4)
  })

  it('reads the 2.1.353 lines, with elapsed time before the reset', () => {
    const windows = parseClaudeUsageText(
      [
        'Current session: 9% used · 37m of 5h · resets Dec 22, 12:40am (America/New_York)',
        'Current week (all models): 7% used · day 2 of 7 · resets Dec 26, 10pm (America/New_York)'
      ].join('\n'),
      Date.UTC(2026, 11, 22, 1, 0)
    )
    expect(windows).toMatchObject([
      { id: 'five_hour', percentUsed: 9, resetsAt: Date.UTC(2026, 11, 22, 5, 40) },
      { id: 'seven_day', percentUsed: 7, resetsAt: Date.UTC(2026, 11, 27, 3, 0) }
    ])
  })

  it('gives up quickly on a long line it cannot read', () => {
    const line = `Current session: 9% used${' · x'.repeat(200)} · resets soon`
    expect(parseClaudeUsageText(line, NOW)).toEqual([])
  })

  it('still parses the 2.1.330 window lines (WS31-8)', async () => {
    const { fetcher } = fetcherWith(ok(STATUS), ok(usageReply()))
    const snap = await fetcher.fetch(ctx())
    expect(snap.error ?? undefined).toBeUndefined()
    expect(snap.windows.length).toBeGreaterThan(0)
  })

  it('does not stop for session if /usage is not a local command even with contributors text (WS31-8)', async () => {
    const contributors = [
      'You are currently using your subscription to power your Claude Code usage',
      '',
      "What's contributing to your usage?",
      'Approximate · sessions on this machine only · shares overlap',
      '',
      'Last 7d · 100 requests · 5 sessions',
      '  80%  Start fresh when you switch tasks · run /clear'
    ].join('\n')
    const turn = ok({ type: 'result', num_turns: 0, total_cost_usd: 0.01, result: contributors })
    const { fetcher, runCommand } = fetcherWith(ok(STATUS), turn)
    const first = await fetcher.fetch(ctx())
    expect(first.error).toMatch(/unrecognised/)
    expect(first.windows).toEqual([])
    // Should not have stopped for the session.
    expect(runCommand).toHaveBeenCalledTimes(2)
    const second = await fetcher.fetch(ctx())
    expect(second.error).toMatch(/unrecognised/)
    expect(second.windows).toEqual([])
    expect(runCommand).toHaveBeenCalledTimes(4)
  })
})
