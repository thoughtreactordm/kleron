// claudeUsage.ts — Claude subscription windows from Claude Code's own `/usage`.
//
// Kleron asks the unmodified `claude` binary, which owns the login, instead of
// reading its credentials and calling Anthropic itself (provider terms audit
// §3.2 / §7 item 5). Two commands, neither of which reaches a model:
//
//   `claude auth status --json` → { loggedIn, subscriptionType, planTier, … }
//   `claude -p /usage --output-format json --no-session-persistence --tools ""`
//     → { local_command: "usage", num_turns: 0, total_cost_usd: 0, result: "…" }
//
// Checked live on Claude Code 2.1.330 (2026-11-27). `/usage` runs as a local
// command: no turn, no tokens, no saved session with the flag. Its figures come
// only as text:
//
//   Current session: 62% used · resets Nov 27, 7:50pm (America/New_York)
//   Current week (all models): 19% used · resets Nov 30, 5am (America/New_York)
//   Current week (Fable): 0% used · resets Nov 30, 5am (America/New_York)
//
// so the parser reads those lines and treats anything else as unrecognised
// rather than inventing a 0%. A reply not marked `local_command: "usage"` that
// ran a turn stops the fetcher for the session, so a future CLI that sent
// `/usage` to the model would cost at most one turn.
//
// WS31-8: on Claude Code 2.1.348 the same invocation still answers
// `local_command: "usage"` with `num_turns: 0`, but the result text is a
// contributors report ("What's contributing to your usage?" …) with no
// window lines at all. That recognised-but-windowless shape stops the
// fetcher for the session instead of logging "unrecognised" every poll.

import {
  KNOWN_WINDOWS,
  makeUsageSnapshot,
  clampPercent,
  type ProviderUsageSnapshot,
  type ProviderUsageWindow
} from '@shared/providerUsage'
import {
  cliRunner,
  parseCliJson,
  type CliCommandOutcome,
  type CliCommandRunner
} from './cliCommand'
import { isRecord, type ProviderUsageFetcher, type UsageFetchContext } from './types'

const CLAUDE_COMMAND = 'claude'
export const CLAUDE_AUTH_STATUS_ARGV = ['auth', 'status', '--json']
export const CLAUDE_USAGE_ARGV = [
  '-p',
  '/usage',
  '--output-format',
  'json',
  '--no-session-persistence',
  '--tools',
  ''
]
const CLAUDE_COMMAND_TIMEOUT_MS = 20_000

export const CLAUDE_SIGNED_OUT = 'Claude Code is not signed in. Run `claude auth login`.'

/** `Max (5x)`-style plan name from what `claude auth status` reports. */
export function describeClaudePlan(status: {
  subscriptionType?: string
  planTier?: string
}): string | null {
  const type = status.subscriptionType?.trim()
  if (!type) return null
  const name = type.charAt(0).toUpperCase() + type.slice(1)
  const multiplier = status.planTier?.trim().match(/(\d+)x/i)?.[1]
  return multiplier ? `${name} (${multiplier}x)` : name
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** The time zone's offset from UTC at `utcMs`, in ms (positive east of Greenwich). */
function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric'
  }).formatToParts(new Date(utcMs))
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value)
  const wall = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour') % 24,
    get('minute'),
    get('second')
  )
  return wall - Math.floor(utcMs / 1000) * 1000
}

/** A wall-clock time in `timeZone` as unix ms (two passes settle DST edges). */
function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string
): number {
  const wall = Date.UTC(year, month, day, hour, minute)
  const first = wall - zoneOffsetMs(wall, timeZone)
  return wall - zoneOffsetMs(first, timeZone)
}

/**
 * `/usage`'s reset time (`Nov 27, 7:50pm`, `Nov 30, 5am`, `7:50pm`, `Dec 1`)
 * in its named zone, as unix ms. It carries no year: the next such moment from
 * `now` (a reset a few minutes past still counts as this year's). Null when the
 * text or the zone isn't understood.
 */
export function parseClaudeResetTime(text: string, timeZone: string, now: number): number | null {
  const match =
    /^(?:([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:,?\s*(\d{4}))?)?(?:,?\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm))?$/i.exec(
      text.trim()
    )
  if (!match || (!match[1] && !match[4])) return null
  const [, monthName, dayText, yearText, hourText, minuteText, meridiem] = match
  try {
    let hour = 0
    if (hourText) {
      hour = Number(hourText) % 12
      if (meridiem.toLowerCase() === 'pm') hour += 12
    }
    const minute = minuteText ? Number(minuteText) : 0
    const today = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric'
    })
      .formatToParts(new Date(now))
      .reduce<Record<string, number>>((acc, p) => ({ ...acc, [p.type]: Number(p.value) }), {})
    const month = monthName ? MONTHS.indexOf(monthName.toLowerCase()) : today.month - 1
    if (month < 0) return null
    const day = dayText ? Number(dayText) : today.day
    if (yearText) return zonedTimeToUtc(Number(yearText), month, day, hour, minute, timeZone)
    const thisYear = zonedTimeToUtc(today.year, month, day, hour, minute, timeZone)
    // A day's grace: the CLI can show a reset that has only just passed.
    return thisYear < now - 24 * 60 * 60 * 1000
      ? zonedTimeToUtc(today.year + 1, month, day, hour, minute, timeZone)
      : thisYear
  } catch {
    // An unknown zone name: Intl throws RangeError.
    return null
  }
}

/**
 * True for the contributors report newer Claude Code versions print for
 * `/usage` (WS31-8, captured on 2.1.348): recognised, but with no plan
 * windows in it.
 */
export function isClaudeContributorsText(text: string): boolean {
  return /what's contributing to your usage/i.test(text)
}

const USAGE_LINE =
  /^Current (session|week)(?:\s*\(([^)]+)\))?:\s*(\d+(?:\.\d+)?)%\s*used(?:\s*·\s*resets\s+(.+?)\s*\(([^)]+)\))?\s*$/i

/**
 * The windows in `/usage`'s text: the session, the account-wide week, and any
 * model-scoped week (`Current week (Fable)`). Empty when no line matches.
 */
export function parseClaudeUsageText(text: string, now: number): ProviderUsageWindow[] {
  const windows: ProviderUsageWindow[] = []
  for (const line of text.split('\n')) {
    const match = USAGE_LINE.exec(line.trim())
    if (!match) continue
    const [, kind, scopeText, percent, resetText, zone] = match
    const scope = scopeText?.replace(/\s+only$/i, '').trim() ?? ''
    const resetsAt = resetText && zone ? parseClaudeResetTime(resetText, zone, now) : null
    const percentUsed = clampPercent(Number(percent))
    if (kind.toLowerCase() === 'session') {
      const meta = KNOWN_WINDOWS.five_hour
      windows.push({
        id: 'five_hour',
        label: meta.label,
        subtitle: meta.subtitle,
        percentUsed,
        resetsAt,
        windowMinutes: meta.minutes
      })
      continue
    }
    const meta = KNOWN_WINDOWS.seven_day
    if (!scope || /^all models$/i.test(scope)) {
      windows.push({
        id: 'seven_day',
        label: meta.label,
        subtitle: meta.subtitle,
        percentUsed,
        resetsAt,
        windowMinutes: meta.minutes
      })
      continue
    }
    windows.push({
      id: `seven_day:${scope.toLowerCase()}`,
      label: `${meta.label} (${scope})`,
      subtitle: `${meta.subtitle}, ${scope} only`,
      percentUsed,
      resetsAt,
      windowMinutes: meta.minutes,
      model: scope.toLowerCase()
    })
  }
  return windows
}

export interface ClaudeUsageFetcherOptions {
  /** Runs `claude` with the given argv; injected by tests. */
  runCommand?: CliCommandRunner
}

function failure(outcome: Extract<CliCommandOutcome, { ok: false }>, what: string): string {
  if (outcome.notInstalled) return 'Claude Code (`claude`) was not found on your PATH.'
  if (outcome.timedOut) return `\`claude ${what}\` timed out.`
  return `\`claude ${what}\` exited with code ${outcome.exitCode ?? 'unknown'}.`
}

export function createClaudeUsageFetcher(
  options: ClaudeUsageFetcherOptions = {}
): ProviderUsageFetcher {
  const run =
    options.runCommand ??
    cliRunner(CLAUDE_COMMAND, {
      cwdName: 'kleron-claude-usage',
      timeoutMs: CLAUDE_COMMAND_TIMEOUT_MS
    })
  /** Set when `/usage` ran as a turn: never run it again this session. */
  let refused: string | null = null
  return {
    brand: 'claude',
    // Claude Code uses its own login to answer; `usage.readLogin.claude` off stops it.
    readsCliLogin: true,
    async fetch(ctx: UsageFetchContext): Promise<ProviderUsageSnapshot> {
      const base = { updatedAt: ctx.now, source: 'cli-command' as const }
      if (refused) return makeUsageSnapshot('claude', { ...base, error: refused })

      const statusRun = await run(CLAUDE_AUTH_STATUS_ARGV)
      const status = parseCliJson(statusRun.stdout)
      if (!isRecord(status)) {
        const why = statusRun.ok
          ? '`claude auth status` printed an unrecognised format.'
          : failure(statusRun, 'auth status')
        ctx.log(why)
        return makeUsageSnapshot('claude', { ...base, error: why })
      }
      if (status.loggedIn !== true) {
        return makeUsageSnapshot('claude', { ...base, signedOut: true, error: CLAUDE_SIGNED_OUT })
      }
      const planName = describeClaudePlan({
        subscriptionType:
          typeof status.subscriptionType === 'string' ? status.subscriptionType : undefined,
        planTier: typeof status.planTier === 'string' ? status.planTier : undefined
      })
      if (!planName) {
        // An API key or a cloud provider: billed per token, no plan windows.
        return makeUsageSnapshot('claude', {
          ...base,
          available: true,
          unmetered: true,
          planName: 'API billing'
        })
      }

      const usageRun = await run(CLAUDE_USAGE_ARGV)
      const reply = parseCliJson(usageRun.stdout)
      if (isRecord(reply) && reply.local_command !== 'usage') {
        if (typeof reply.num_turns === 'number' && reply.num_turns > 0) {
          refused =
            'This Claude Code version ran `/usage` as an agent turn instead of a command, so Kleron stopped checking Claude plan usage until restart. Update Claude Code.'
          ctx.log('claude ran /usage as an agent turn; usage checks stopped')
          return makeUsageSnapshot('claude', { ...base, planName, error: refused })
        }
      }
      if (!usageRun.ok) {
        const why = failure(usageRun, '-p /usage')
        ctx.log(why)
        return makeUsageSnapshot('claude', {
          ...base,
          planName,
          error: `${why} Run \`claude -p /usage\` in a terminal to check.`
        })
      }
      const text = isRecord(reply) && typeof reply.result === 'string' ? reply.result : ''
      const isLocalUsageCommand = isRecord(reply) && reply.local_command === 'usage'
      const windows = isLocalUsageCommand ? parseClaudeUsageText(text, ctx.now) : []
      if (isLocalUsageCommand && windows.length === 0 && isClaudeContributorsText(text)) {
        // WS31-8: Claude Code 2.1.348's `/usage` (print mode) kept the
        // contributors section 2.1.330 printed but dropped the plan-window
        // lines above it. Contributors with no windows is recognised, but
        // carries no percentages or resets to parse — say so once and stop
        // polling a binary that cannot answer until restart.
        refused =
          'This Claude Code version reports usage contributors instead of plan windows, so Kleron stopped checking Claude plan usage until restart. Update Claude Code.'
        ctx.log('claude /usage reports contributors, not plan windows; usage checks stopped')
        return makeUsageSnapshot('claude', { ...base, planName, error: refused })
      }
      if (windows.length === 0) {
        ctx.log('unrecognised /usage output')
        return makeUsageSnapshot('claude', {
          ...base,
          planName,
          error:
            'Could not read Claude plan usage: `claude -p /usage` printed an unrecognised format.'
        })
      }
      return makeUsageSnapshot('claude', { ...base, available: true, planName, windows })
    }
  }
}
