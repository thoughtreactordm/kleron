// antigravityUsage.ts — Antigravity plan quotas from `agy -p /usage` (WS40-12).
//
// On a Google sign-in, agy's read-only slash commands answer in print mode
// "without starting an agent turn, spending quota, or leaving a conversation
// behind" (agy 1.5.18 changelog; checked live: `num_turns: 0`, zero tokens,
// `conversation_id: ""`). `--output-format json` puts the figures under
// `command.data`:
//
//   /usage   → groups[] { name, description: "Models within this group: …",
//              buckets[] { id, window: '5h' | 'weekly', remaining_fraction, reset_time } }
//   /credits → { remaining_credits, upgrade_uri }
//
// Each group is a quota pool its models share. A bucket nobody has touched
// reports a `1970-01-01T00:00:00Z` reset: unused, with no reset pending.
//
// agy owns the Google sign-in, so Kleron never sees a token; it only runs the
// command. It never runs while Antigravity is off, `agy` is missing, or the
// sign-in is a Gemini API key or Vertex: those users watch AI Studio or the
// Cloud Console, and Kleron doesn't call Google APIs on their credentials.

import { execFile } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  clampPercent,
  describeWindowMinutes,
  FIVE_HOURS_MIN,
  makeUsageSnapshot,
  nameTokens,
  SEVEN_DAYS_MIN,
  sortWindowsByPressure,
  type ProviderUsageCredits,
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
import { resolveSpawnTarget } from '../../platform/executable'
import { isRecord, toEpochMs, type ProviderUsageFetcher } from './types'

const PRINT_TIMEOUT_S = 15
export const AGY_USAGE_ARGV = [
  '-p',
  '/usage',
  '--output-format',
  'json',
  '--print-timeout',
  `${PRINT_TIMEOUT_S}s`
]
export const AGY_CREDITS_ARGV = [
  '-p',
  '/credits',
  '--output-format',
  'json',
  '--print-timeout',
  `${PRINT_TIMEOUT_S}s`
]
const AGY_COMMAND_TIMEOUT_MS = (PRINT_TIMEOUT_S + 5) * 1000

/** What the fetcher may do, from `antigravity.enabled`, the PATH probe and `antigravity.apiAuth`. */
export type AgyUsageGate = 'off' | 'not-installed' | AgySignIn['kind']

export type AgyCommandOutcome =
  | { ok: true; stdout: string; stderr: string }
  | {
      ok: false
      notInstalled?: boolean
      timedOut?: boolean
      exitCode?: number | null
      stdout: string
      stderr: string
    }

export interface AntigravityUsageFetcherOptions {
  gate(): AgyUsageGate
  /** Runs `agy` with the given argv on the Google sign-in; injected by tests. */
  runCommand?: (argv: readonly string[]) => Promise<AgyCommandOutcome>
}

export const AGY_USAGE_SIGNED_OUT =
  'Antigravity is not signed in. Run `agy` in a terminal and sign in with Google.'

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
 * e.g. "Gemini Models" / "Models within this group: Gemini 4 Neon, Gemini 3.8 Flash"
 *        -> ['gemini-4-neon', 'gemini-3-8-flash', 'gemini']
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

/** `command.data` of a print-mode slash command, or null when the reply isn't one. */
function commandData(raw: unknown, name: string): Record<string, unknown> | null {
  if (!isRecord(raw) || !isRecord(raw.command) || raw.command.name !== name) return null
  return isRecord(raw.command.data) ? raw.command.data : null
}

/**
 * Parse `/usage` JSON into one window per bucket, pooled by group. Null when
 * the reply has no `command.data.groups` (an unknown shape must not turn into
 * a made-up 0%).
 */
export function parseAgyUsage(raw: unknown): ProviderUsageWindow[] | null {
  const data = commandData(raw, 'usage')
  if (!data || !Array.isArray(data.groups)) return null
  const windows: ProviderUsageWindow[] = []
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
      // agy's "never used" marker: the epoch, which would otherwise read as a
      // reset long past (and `windowsAsOf` would keep asking for fresh figures).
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
        ...(appliesTo.length > 0 && { appliesTo })
      })
    }
  })
  return sortWindowsByPressure(windows)
}

/** Parse `/credits` JSON into the AI credits line, or [] when there are none left to show. */
export function parseAgyCredits(raw: unknown): ProviderUsageCredits[] {
  const balance = commandData(raw, 'credits')?.remaining_credits
  if (typeof balance !== 'number' || !Number.isFinite(balance) || balance <= 0) return []
  return [{ label: 'AI credits', balance, unit: 'credits' }]
}

/**
 * The JSON object agy printed: the whole of stdout, or else its last line that
 * parses (a stray log line ahead of it must not hide the reply).
 */
export function parseAgyPrintJson(stdout: string): unknown {
  const text = stdout.trim()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    for (const line of text.split('\n').reverse()) {
      try {
        return JSON.parse(line)
      } catch {
        // keep looking
      }
    }
    return null
  }
}

/**
 * True when agy ran the "command" as an agent turn: a release that no longer
 * knows it treats `/usage` as a prompt, which spends quota.
 */
function ranAgentTurn(raw: unknown): boolean {
  return isRecord(raw) && typeof raw.num_turns === 'number' && raw.num_turns > 0
}

async function runAgyCommand(argv: readonly string[]): Promise<AgyCommandOutcome> {
  // A dedicated cwd, so nothing agy might note about its workspace lands in a project.
  const cwd = join(tmpdir(), 'kleron-agy-usage')
  await mkdir(cwd, { recursive: true })
  const target = resolveSpawnTarget(AGY_COMMAND, [...argv])
  return new Promise((resolve) => {
    execFile(
      target.command,
      target.args,
      {
        cwd,
        env: spawnEnv(agySpawnEnv({ kind: 'google' }).env),
        timeout: AGY_COMMAND_TIMEOUT_MS,
        windowsHide: true
      },
      (err, stdout, stderr) => {
        if (!err) return resolve({ ok: true, stdout, stderr })
        const code = (err as NodeJS.ErrnoException).code
        resolve({
          ok: false,
          notInstalled: code === 'ENOENT',
          timedOut: err.killed,
          exitCode: typeof code === 'number' ? code : null,
          stdout,
          stderr
        })
      }
    )
  })
}

export function createAntigravityUsageFetcher(
  options: AntigravityUsageFetcherOptions
): ProviderUsageFetcher {
  const run = options.runCommand ?? runAgyCommand
  /** Set when agy answered with an agent turn: never run it again this session. */
  let refused: string | null = null
  return {
    brand: 'antigravity',
    // agy reads its own Google sign-in to answer; `usage.readLogin.antigravity` off stops it.
    readsCliLogin: true,
    async fetch(ctx) {
      const base = { updatedAt: ctx.now, source: 'cli-command' as const }
      const gate = options.gate()
      if (gate === 'off') {
        return makeUsageSnapshot('antigravity', {
          ...base,
          source: 'none',
          error: 'Antigravity is off (Settings → Agent runtimes).'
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

      const refuse = (command: string): string => {
        refused = `This agy version ran \`${command}\` as an agent turn instead of a command, so Kleron stopped checking Antigravity plan usage until restart. Update agy.`
        ctx.log(`agy ran ${command} as an agent turn; usage checks stopped`)
        return refused
      }

      const outcome = await run(AGY_USAGE_ARGV)
      const raw = parseAgyPrintJson(outcome.stdout)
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
        return makeUsageSnapshot('antigravity', { ...base, error: refuse('/usage') })
      }
      if (!outcome.ok) {
        const why = outcome.notInstalled
          ? `\`agy\` was not found. ${AGY_NOT_INSTALLED_REMEDY}`
          : outcome.timedOut
            ? 'agy /usage timed out.'
            : `agy /usage exited with code ${outcome.exitCode ?? 'unknown'}.`
        ctx.log(why)
        return makeUsageSnapshot('antigravity', {
          ...base,
          error: outcome.notInstalled ? why : `${why} Run \`agy -p /usage\` in a terminal to check.`
        })
      }
      const windows = parseAgyUsage(raw)
      if (!windows) {
        ctx.log('unrecognised /usage output')
        return makeUsageSnapshot('antigravity', {
          ...base,
          error: 'Could not read Antigravity plan usage: agy /usage printed an unrecognised format.'
        })
      }

      // Credits are a bonus line: a failure here never hides the windows.
      const creditsRun = await run(AGY_CREDITS_ARGV)
      const creditsRaw = creditsRun.ok ? parseAgyPrintJson(creditsRun.stdout) : null
      if (!creditsRun.ok) ctx.log('agy /credits failed; showing windows only')
      if (ranAgentTurn(creditsRaw)) refuse('/credits')
      const credits = refused ? [] : parseAgyCredits(creditsRaw)

      return makeUsageSnapshot('antigravity', { ...base, available: true, windows, credits })
    }
  }
}
