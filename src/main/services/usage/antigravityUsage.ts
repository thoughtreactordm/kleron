// antigravityUsage.ts — Antigravity plan quotas from `agy usage --json`.
//
// On a Google sign-in, `agy usage --json` queries account quota usage directly
// without starting an agent turn, spending quota, or leaving a conversation
// behind (checked live on agy 1.5.28: `num_turns: 0`, zero tokens,
// `conversation_id: ""`). `--json` puts the figures under `command.data`:
//
//   groups[] { name, description: "Models within this group: …",
//              buckets[] { id, window: '5h' | 'weekly', remaining_fraction, reset_time? } }
//
// Each group is a quota pool its models share. An unused bucket either omits
// `reset_time` or reports `1970-01-01T00:00:00Z`: unused, with no reset pending.
//
// agy owns the Google sign-in, so Kleron never sees a token; it only runs the
// official `agy usage` subcommand. It never runs while Antigravity is off,
// `agy` is missing, or the sign-in is a Gemini API key or Vertex: those users
// watch AI Studio or the Cloud Console, and Kleron doesn't call Google APIs on
// their credentials.
//
// WS31-8: older agy has no `usage` subcommand at all (installed 1.5.18:
// `agy usage --json` → exit 2, `unexpected argument "usage"`; `agy --help`
// lists no usage). That maps to a stopped-until-restart error below, not a
// bare exit code every poll.

import {
  clampPercent,
  describeWindowMinutes,
  FIVE_HOURS_MIN,
  makeUsageSnapshot,
  nameTokens,
  SEVEN_DAYS_MIN,
  sortWindowsByPressure,
  type ProviderUsageWindow
} from '@shared/providerUsage'
import { spawnEnv } from '../../adapters/acp/acpProcess'
import {
  AGY_COMMAND,
  AGY_NOT_INSTALLED_REMEDY,
  agySpawnEnv,
  isAgySignInFailure,
  type AgySignIn
} from '../../adapters/antigravity/agyAcp'
import {
  cliRunner,
  parseCliJson,
  type CliCommandOutcome,
  type CliCommandRunner
} from './cliCommand'
import { isRecord, toEpochMs, type ProviderUsageFetcher } from './types'

export const AGY_USAGE_ARGV = ['usage', '--json'] as const
const AGY_COMMAND_TIMEOUT_MS = 20_000
/** Each check briefly boots `agy`, so coalesce activity refreshes to at most once every 5 minutes. */
const AGY_ACTIVITY_MIN_GAP_MS = 5 * 60 * 1000
/** Background checks for the bottom bar: polite hourly cadence while keeping 5-hour windows fresh. */
export const AGY_BACKGROUND_MIN_GAP_MS = 60 * 60 * 1000

/** What the fetcher may do, from `antigravity.enabled`, the PATH probe and `antigravity.apiAuth`. */
export type AgyUsageGate = 'off' | 'not-installed' | AgySignIn['kind']

export type AgyCommandOutcome = CliCommandOutcome

export interface AntigravityUsageFetcherOptions {
  gate(): AgyUsageGate
  /** Runs `agy` with the given argv on the Google sign-in; injected by tests. */
  runCommand?: CliCommandRunner
}

export const AGY_USAGE_SIGNED_OUT =
  'Antigravity is not signed in. Run `agy login` in a terminal and sign in with Google.'

/** Words in a pool name that never appear in a model id. */
const GENERIC_POOL_WORDS = new Set(['model', 'models'])

/** Split a list of model names into `appliesTo` entries (`Gemini 4 Argon` → `gemini-4-argon`). */
function poolEntries(list: string): string[] {
  const entries = list
    .split(/,|&|\band\b/i)
    .map((name) => nameTokens(name).filter((t) => !GENERIC_POOL_WORDS.has(t)))
    .filter((tokens) => tokens.length > 0)
    .map((tokens) => tokens.join('-'))
  return [...new Set(entries)]
}

/**
 * The model names a pool covers: its description's list, then its name. Full
 * names are kept, so `windowsForModel` picks the pool that names a model most
 * specifically; the name's bare family (`gemini`) catches models the list
 * leaves out.
 *
 * e.g. "Gemini Models" / "Models within this group: Gemini 4 Neon, Gemini 4 Carbon"
 *        -> ['gemini-4-neon', 'gemini-4-carbon', 'gemini']
 */
function parseAppliesTo(description: unknown, name: unknown): string[] {
  const listed =
    typeof description === 'string' && description.includes(':')
      ? poolEntries(description.slice(description.indexOf(':') + 1))
      : []
  const named = typeof name === 'string' ? poolEntries(name) : []
  return [...new Set([...listed, ...named])]
}

const WINDOW_MINUTES: Record<string, number> = { '5h': FIVE_HOURS_MIN, weekly: SEVEN_DAYS_MIN }

/** `command.data` of an `agy usage --json` reply, or null when the shape doesn't match. */
function commandData(raw: unknown, name: string): Record<string, unknown> | null {
  if (!isRecord(raw) || !isRecord(raw.command) || raw.command.name !== name) return null
  return isRecord(raw.command.data) ? raw.command.data : null
}

/**
 * Parse `agy usage --json` into one window per bucket, pooled by group. Null
 * when the reply has no `command.data.groups` (an unknown shape must not turn
 * into a made-up 0%).
 */
export function parseAgyUsage(raw: unknown): ProviderUsageWindow[] | null {
  const data = commandData(raw, 'usage')
  if (!data || !Array.isArray(data.groups)) return null
  const windows: ProviderUsageWindow[] = []
  // Antigravity's own pool is the first one naming Gemini (else the first
  // listed): the bottom bar headlines it, not the Claude and GPT pool.
  const geminiIndex = data.groups.findIndex(
    (group) =>
      isRecord(group) && typeof group.name === 'string' && nameTokens(group.name).includes('gemini')
  )
  const primaryIndex = Math.max(0, geminiIndex)
  data.groups.forEach((group, groupIndex) => {
    if (!isRecord(group) || !Array.isArray(group.buckets)) return
    const pool = typeof group.name === 'string' ? group.name.trim() : ''
    const appliesTo = parseAppliesTo(group.description, group.name)
    for (const bucket of group.buckets) {
      if (!isRecord(bucket)) continue
      const remaining = bucket.remaining_fraction
      if (typeof remaining !== 'number' || !Number.isFinite(remaining)) continue
      const windowKey = typeof bucket.window === 'string' ? bucket.window : ''
      const windowMinutes = WINDOW_MINUTES[windowKey] ?? null
      const id =
        typeof bucket.id === 'string' && bucket.id.trim()
          ? bucket.id.trim()
          : `${groupIndex}:${windowKey}`
      const described = describeWindowMinutes(windowMinutes, {
        label: typeof bucket.name === 'string' && bucket.name.trim() ? bucket.name.trim() : id,
        subtitle: windowKey || 'Quota window'
      })
      // Unused buckets either omit `reset_time` or report the epoch, which would
      // otherwise read as a reset long past (and `windowsAsOf` would keep polling).
      const reset = toEpochMs(bucket.reset_time)
      const unused = reset != null && reset <= 0
      windows.push({
        id,
        label: described.label,
        subtitle: pool ? `${pool} · ${described.subtitle}` : described.subtitle,
        percentUsed: unused ? 0 : clampPercent((1 - remaining) * 100),
        resetsAt: unused ? null : reset,
        windowMinutes,
        ...(pool && { pool }),
        ...(appliesTo.length > 0 && { appliesTo }),
        ...(groupIndex === primaryIndex && { primary: true })
      })
    }
  })
  return sortWindowsByPressure(windows)
}

/** The JSON object agy printed (a stray log line ahead of it must not hide the reply). */
export const parseAgyUsageJson = parseCliJson

/**
 * Safety guard: true when agy ran a turn instead of the local usage command,
 * which would spend quota.
 */
function ranAgentTurn(raw: unknown): boolean {
  return isRecord(raw) && typeof raw.num_turns === 'number' && raw.num_turns > 0
}

/**
 * True when the installed agy predates the `usage` subcommand (WS31-8).
 * The unknown-command shapes must name `usage` on the same line: an
 * unrelated failure that merely mentions an unknown command (a typo'd flag
 * path, a removed subcommand Kleron does not call) must not stop polling.
 */
export function isAgyUsageUnsupported(outcome: AgyCommandOutcome): boolean {
  if (outcome.ok) return false
  const text = `${outcome.stdout}\n${outcome.stderr}`
  return /unexpected argument ["']usage["']|(unknown|unrecognized|no such) (?:command|subcommand)[^\n]*\busage\b/i.test(
    text
  )
}

/** agy on the Google sign-in, from a dedicated cwd so nothing it notes lands in a project. */
const runAgyCommand = cliRunner(AGY_COMMAND, {
  cwdName: 'kleron-agy-usage',
  timeoutMs: AGY_COMMAND_TIMEOUT_MS,
  env: () => spawnEnv(agySpawnEnv({ kind: 'google' }).env)
})

export function createAntigravityUsageFetcher(
  options: AntigravityUsageFetcherOptions
): ProviderUsageFetcher {
  const run = options.runCommand ?? runAgyCommand
  /** Set if agy ever answered with an agent turn: never run it again this session. */
  let refused: string | null = null
  return {
    brand: 'antigravity',
    // agy reads its own Google sign-in to answer; `usage.readLogin.antigravity` off stops it.
    readsCliLogin: true,
    activityMinGapMs: AGY_ACTIVITY_MIN_GAP_MS,
    backgroundMinGapMs: AGY_BACKGROUND_MIN_GAP_MS,
    async fetch(ctx) {
      const base = { updatedAt: ctx.now, source: 'cli-command' as const }
      const gate = options.gate()
      if (gate === 'off') {
        return makeUsageSnapshot('antigravity', {
          ...base,
          source: 'none',
          error: 'Antigravity is off (Settings → Providers → Antigravity).'
        })
      }
      if (gate === 'not-installed') {
        return makeUsageSnapshot('antigravity', {
          ...base,
          source: 'none',
          error: `\`agy\` was not found. ${AGY_NOT_INSTALLED_REMEDY}`
        })
      }
      if (gate !== 'google') {
        // Billed to the key's or the project's Google Cloud account, not a plan.
        return makeUsageSnapshot('antigravity', {
          ...base,
          source: 'none',
          available: true,
          unmetered: true,
          planName: gate === 'vertex' ? 'Vertex AI' : 'Gemini API key'
        })
      }
      if (refused) return makeUsageSnapshot('antigravity', { ...base, error: refused })

      const outcome = await run(AGY_USAGE_ARGV)
      const raw = parseAgyUsageJson(outcome.stdout)
      const succeeded = outcome.ok && isRecord(raw) && raw.status === 'SUCCESS'
      const response = isRecord(raw) && typeof raw.response === 'string' ? raw.response : ''
      if (!succeeded && [outcome.stdout, outcome.stderr, response].some(isAgySignInFailure)) {
        return makeUsageSnapshot('antigravity', {
          ...base,
          signedOut: true,
          error: AGY_USAGE_SIGNED_OUT
        })
      }
      if (ranAgentTurn(raw)) {
        refused =
          'This agy version ran `agy usage` as an agent turn instead of a command, so Kleron stopped checking Antigravity plan usage until restart. Update agy.'
        ctx.log('agy ran usage as an agent turn; usage checks stopped')
        return makeUsageSnapshot('antigravity', { ...base, error: refused })
      }
      if (!outcome.ok && isAgyUsageUnsupported(outcome)) {
        // WS31-8: installed agy 1.5.18 has no `usage` subcommand at all
        // (`Error: unexpected argument "usage"`, exit 2). The argv is right
        // (verified on 1.5.28); this binary is just too old, and retrying
        // every poll would spam the same bare exit code forever.
        refused =
          'This agy version does not support `agy usage`, so Kleron stopped checking Antigravity plan usage until restart. Update agy (usage is verified on agy 1.5.28).'
        ctx.log('agy does not support usage; usage checks stopped')
        return makeUsageSnapshot('antigravity', { ...base, error: refused })
      }
      if (!outcome.ok) {
        const why = outcome.notInstalled
          ? `\`agy\` was not found. ${AGY_NOT_INSTALLED_REMEDY}`
          : outcome.timedOut
            ? 'agy usage timed out.'
            : `agy usage exited with code ${outcome.exitCode ?? 'unknown'}.`
        ctx.log(why)
        return makeUsageSnapshot('antigravity', {
          ...base,
          error: outcome.notInstalled ? why : `${why} Run \`agy usage\` in a terminal to check.`
        })
      }
      const windows = parseAgyUsage(raw)
      if (!windows) {
        ctx.log('unrecognised agy usage output')
        return makeUsageSnapshot('antigravity', {
          ...base,
          error: 'Could not read Antigravity plan usage: agy usage printed an unrecognised format.'
        })
      }

      return makeUsageSnapshot('antigravity', { ...base, available: true, windows })
    }
  }
}
