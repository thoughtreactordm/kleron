// ---------------------------------------------------------------------------
// codexUsage.ts — OpenAI Codex subscription windows and token usage.
//
// Kleron brand: 'openai'
//
// Kleron never reads Codex's login or calls OpenAI itself (provider terms
// audit §4.2 / §7 item 6; the `chatgpt.com/backend-api/wham/usage` call is gone):
//   • Sign-in: `codex login status`, which prints `Logged in using ChatGPT`,
//     `Logged in using an API key …` or `Not logged in` (exit 1; codex-cli 0.168).
//   • Windows: the most recent `rollout-*.jsonl` files in
//     `<CODEX_HOME | ~/.codex>/sessions/<year>/<month>/<day>/`, scanned from
//     the end backwards for active rate_limits and token_usage telemetry that
//     Codex itself wrote after each turn.
//   • API key: reports source 'api-key' with limits unavailable.
// ---------------------------------------------------------------------------

import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  clampPercent,
  describeWindowMinutes,
  makeUsageSnapshot,
  type ProviderUsageCredits,
  type ProviderUsageSnapshot,
  type ProviderUsageWindow
} from '@shared/providerUsage'
import { cliRunner, type CliCommandRunner } from './cliCommand'
import { toEpochMs, type ProviderUsageFetcher, type UsageFetchContext } from './types'

export const CODEX_LOGIN_STATUS_ARGV = ['login', 'status']
const CODEX_COMMAND_TIMEOUT_MS = 20_000

export interface CodexRateLimitWindow {
  used_percent: number
  window_minutes: number
  resets_at: number
}

export interface CodexRateLimits {
  limit_id?: string
  /** The ChatGPT plan (`free`, `plus`, `pro`), as Codex recorded it with the limits. */
  plan_type?: string | null
  primary?: CodexRateLimitWindow | null
  secondary?: CodexRateLimitWindow | null
  credits?: {
    has_credits?: boolean
    unlimited?: boolean
    balance?: number | string | null
  } | null
}

export interface ParsedCodexRateLimits {
  planName: string | null
  windows: ProviderUsageWindow[]
  credits: ProviderUsageCredits[]
}

export interface CodexUsageFetcherOptions {
  readFile?: (path: string) => Promise<string>
  listDir?: (path: string) => Promise<string[]>
  stat?: (path: string) => Promise<{ mtimeMs: number; isDirectory: boolean }>
  /** Runs `codex` with the given argv (`login status`); injected by tests. */
  runCommand?: CliCommandRunner
}

interface SessionScanResult {
  rateLimits: CodexRateLimits | null
  sawTokenCount: boolean
}

/** `$CODEX_HOME` when set, else `~/.codex`. Evaluated per call. */
export function resolveCodexHome(env: NodeJS.ProcessEnv, homeDir: string): string {
  const custom = env.CODEX_HOME?.trim()
  return custom ? custom : join(homeDir, '.codex')
}

export function resolveCodexSessionsDir(env: NodeJS.ProcessEnv, homeDir: string): string {
  return join(resolveCodexHome(env, homeDir), 'sessions')
}

// ---------------------------------------------------------------------------
// Rate-limit parser: a session log's `rate_limits` block into windows. Parsing
// is defensive, so an unexpected shape never throws.
// ---------------------------------------------------------------------------

export function parseCodexRateLimits(raw: unknown, now: number): ParsedCodexRateLimits {
  const windows: ProviderUsageWindow[] = []
  const credits: ProviderUsageCredits[] = []

  if (!raw || typeof raw !== 'object') {
    return { planName: null, windows, credits }
  }

  const rawObj = raw as Record<string, unknown>
  const planName =
    typeof rawObj.plan_type === 'string' && rawObj.plan_type.trim() ? rawObj.plan_type.trim() : null

  const rateLimit =
    rawObj.rate_limit && typeof rawObj.rate_limit === 'object'
      ? (rawObj.rate_limit as Record<string, unknown>)
      : rawObj.rate_limits && typeof rawObj.rate_limits === 'object'
        ? (rawObj.rate_limits as Record<string, unknown>)
        : null

  if (rateLimit) {
    const slots: Array<'primary' | 'secondary'> = ['primary', 'secondary']
    for (const slot of slots) {
      const winRaw =
        slot === 'primary'
          ? (rateLimit.primary_window ?? rateLimit.primary)
          : (rateLimit.secondary_window ?? rateLimit.secondary)

      if (!winRaw || typeof winRaw !== 'object') continue
      const winObj = winRaw as Record<string, unknown>

      const usedPercent =
        typeof winObj.used_percent === 'number'
          ? winObj.used_percent
          : typeof winObj.usedPercent === 'number'
            ? winObj.usedPercent
            : null

      if (usedPercent == null || !Number.isFinite(usedPercent)) continue

      let windowMinutes: number | null = null
      if (
        typeof winObj.limit_window_seconds === 'number' &&
        Number.isFinite(winObj.limit_window_seconds)
      ) {
        windowMinutes = winObj.limit_window_seconds / 60
      } else if (
        typeof winObj.window_minutes === 'number' &&
        Number.isFinite(winObj.window_minutes)
      ) {
        windowMinutes = winObj.window_minutes
      }

      let resetsAt: number | null = null
      if (
        typeof winObj.reset_after_seconds === 'number' &&
        Number.isFinite(winObj.reset_after_seconds)
      ) {
        resetsAt = now + Math.round(winObj.reset_after_seconds * 1000)
      } else if (winObj.resets_at != null) {
        resetsAt = toEpochMs(winObj.resets_at)
      }

      const fallback = {
        label: slot === 'secondary' ? 'Secondary usage' : 'Usage',
        subtitle: 'Usage window'
      }
      const meta = describeWindowMinutes(windowMinutes, fallback)

      windows.push({
        id: slot,
        label: meta.label,
        subtitle: meta.subtitle,
        percentUsed: clampPercent(usedPercent),
        resetsAt,
        windowMinutes
      })
    }
  }

  const rawCredits =
    rawObj.credits && typeof rawObj.credits === 'object'
      ? (rawObj.credits as Record<string, unknown>)
      : null

  if (rawCredits) {
    let balance: number | null = null
    if (typeof rawCredits.balance === 'number' && Number.isFinite(rawCredits.balance)) {
      balance = rawCredits.balance
    } else if (typeof rawCredits.balance === 'string') {
      const parsed = Number.parseFloat(rawCredits.balance)
      balance = Number.isFinite(parsed) ? parsed : null
    }

    credits.push({
      label: 'Credits',
      balance,
      unit: 'credits',
      ...(typeof rawCredits.unlimited === 'boolean' && { unlimited: rawCredits.unlimited })
    })
  }

  return { planName, windows, credits }
}

// ---------------------------------------------------------------------------
// Session log helpers and parsers
// ---------------------------------------------------------------------------

/**
 * Drop expired windows from a CodexRateLimits block.
 *
 * Each slot carries its own `resets_at` Unix-seconds timestamp. Because JSONL
 * session files are append-only, older events contain stale percentages after
 * a reset occurs (bug #120). Drops windows whose resets_at <= nowSeconds.
 * Returns null when neither window is active.
 */
export function filterRateLimitsByExpiry(
  rateLimits: CodexRateLimits,
  nowSeconds: number
): CodexRateLimits | null {
  const primary = rateLimits.primary ?? null
  const secondary = rateLimits.secondary ?? null

  const primaryActive =
    primary !== null && (typeof primary.resets_at !== 'number' || primary.resets_at > nowSeconds)
  const secondaryActive =
    secondary !== null &&
    (typeof secondary.resets_at !== 'number' || secondary.resets_at > nowSeconds)

  if (!primaryActive && !secondaryActive) return null

  return {
    ...rateLimits,
    primary: primaryActive ? primary : null,
    secondary: secondaryActive ? secondary : null
  }
}

/**
 * Extract token_count payload from a single JSONL event line.
 * Handles both top-level token_count events and wrapped event_msg envelopes.
 */
export function parseCodexTokenCountLine(line: string): Record<string, unknown> | null {
  const trimmed = line.trim()
  if (!trimmed) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    // partially written or non-JSON log line: skip it (per line, so not logged)
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const event = parsed as Record<string, unknown>

  if (event.type === 'token_count') {
    return event
  }
  if (event.type === 'event_msg' && event.payload && typeof event.payload === 'object') {
    const payload = event.payload as Record<string, unknown>
    if (payload.type === 'token_count') {
      return payload
    }
  }
  return null
}

/**
 * Numeric session dirs (year, month, day), newest first. Anything else
 * (`archived`, a backup folder) is dropped: sorted in, it landed ahead of the
 * year dirs and the `.slice(0, 2)` below then hid the current year.
 */
function sortNumericDesc(names: string[]): string[] {
  return names.filter((name) => /^\d+$/.test(name)).sort((a, b) => Number(b) - Number(a))
}

async function getSubdirs(
  dir: string,
  listDirFn: (path: string) => Promise<string[]>,
  statFn: (path: string) => Promise<{ mtimeMs: number; isDirectory: boolean }>
): Promise<string[]> {
  try {
    const entries = await listDirFn(dir)
    const subdirs: string[] = []
    for (const name of entries) {
      try {
        const s = await statFn(join(dir, name))
        if (s.isDirectory) {
          subdirs.push(name)
        }
      } catch {
        // Skip entry if stat fails
      }
    }
    return sortNumericDesc(subdirs)
  } catch {
    // no Codex sessions directory yet: no sessions to read
    return []
  }
}

async function getRecentRolloutFiles(
  sessionsDir: string,
  listDirFn: (path: string) => Promise<string[]>,
  statFn: (path: string) => Promise<{ mtimeMs: number; isDirectory: boolean }>
): Promise<string[]> {
  const files: Array<{ path: string; mtimeMs: number }> = []

  const years = (await getSubdirs(sessionsDir, listDirFn, statFn)).slice(0, 2)
  for (const year of years) {
    const yearPath = join(sessionsDir, year)
    const months = (await getSubdirs(yearPath, listDirFn, statFn)).slice(0, 2)
    for (const month of months) {
      const monthPath = join(yearPath, month)
      const days = (await getSubdirs(monthPath, listDirFn, statFn)).slice(0, 3)
      for (const day of days) {
        const dayPath = join(monthPath, day)
        try {
          const entries = await listDirFn(dayPath)
          const rolloutNames = entries.filter(
            (f) => f.startsWith('rollout-') && f.endsWith('.jsonl')
          )
          for (const name of rolloutNames) {
            const filePath = join(dayPath, name)
            try {
              const s = await statFn(filePath)
              if (!s.isDirectory) {
                files.push({ path: filePath, mtimeMs: s.mtimeMs })
              }
            } catch {
              // Skip un-statable file
            }
          }
        } catch {
          // Skip day if listDir fails
        }
      }
    }
  }

  files.sort((a, b) => b.mtimeMs - a.mtimeMs)
  return files.slice(0, 5).map((f) => f.path)
}

async function scanCodexSessions(
  sessionsDir: string,
  nowMs: number,
  listDirFn: (path: string) => Promise<string[]>,
  statFn: (path: string) => Promise<{ mtimeMs: number; isDirectory: boolean }>,
  readFileFn: (path: string) => Promise<string>
): Promise<SessionScanResult> {
  const recentFiles = await getRecentRolloutFiles(sessionsDir, listDirFn, statFn)
  if (recentFiles.length === 0) {
    return { rateLimits: null, sawTokenCount: false }
  }

  let sawTokenCount = false
  let foundRateLimits: CodexRateLimits | null = null

  const nowSeconds = nowMs / 1000

  for (const filePath of recentFiles) {
    let content = ''
    try {
      content = await readFileFn(filePath)
    } catch {
      // rollout file rotated or removed since listing: try the next one
      continue
    }

    const lines = content.split('\n')
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim()
      if (!line) continue

      const payload = parseCodexTokenCountLine(line)
      if (!payload) continue

      if (!sawTokenCount) {
        const info = payload.info as Record<string, unknown> | undefined
        const totalTokenUsage = info?.total_token_usage as Record<string, unknown> | undefined
        if (typeof totalTokenUsage?.total_tokens === 'number') {
          sawTokenCount = true
        }
      }

      if (!foundRateLimits) {
        const rawLimits = payload.rate_limits as CodexRateLimits | undefined
        if (rawLimits && (rawLimits.primary || rawLimits.secondary)) {
          const candidate = filterRateLimitsByExpiry(rawLimits, nowSeconds)
          if (candidate) {
            foundRateLimits = candidate
            break
          }
        }
      }
    }

    if (foundRateLimits) {
      break
    }
  }

  return { rateLimits: foundRateLimits, sawTokenCount }
}

async function readSessionLogSnapshot(
  ctx: UsageFetchContext,
  listDirFn: (path: string) => Promise<string[]>,
  statFn: (path: string) => Promise<{ mtimeMs: number; isDirectory: boolean }>,
  readFileFn: (path: string) => Promise<string>
): Promise<ProviderUsageSnapshot> {
  const sessionsDir = resolveCodexSessionsDir(ctx.env, ctx.homeDir)
  const { rateLimits, sawTokenCount } = await scanCodexSessions(
    sessionsDir,
    ctx.now,
    listDirFn,
    statFn,
    readFileFn
  )

  if (rateLimits) {
    const { planName, windows, credits } = parseCodexRateLimits(
      { rate_limits: rateLimits, credits: rateLimits.credits, plan_type: rateLimits.plan_type },
      ctx.now
    )

    return makeUsageSnapshot('openai', {
      updatedAt: ctx.now,
      available: true,
      planName: planName ? planName.charAt(0).toUpperCase() + planName.slice(1) : null,
      limitsAvailable: windows.length > 0,
      windows,
      credits,
      source: 'session-log',
      error: null
    })
  }

  if (sawTokenCount) {
    return makeUsageSnapshot('openai', {
      updatedAt: ctx.now,
      available: true,
      limitsAvailable: false,
      windows: [],
      source: 'session-log',
      error: null
    })
  }

  return makeUsageSnapshot('openai', {
    updatedAt: ctx.now,
    available: false,
    limitsAvailable: false,
    windows: [],
    source: 'session-log',
    error:
      'No Codex usage yet. Codex records its limits after each turn, so they show after your next one.'
  })
}

const defaultReadFile = (p: string): Promise<string> => readFile(p, 'utf8')
const defaultListDir = (p: string): Promise<string[]> => readdir(p)
const defaultStat = async (p: string): Promise<{ mtimeMs: number; isDirectory: boolean }> => {
  const s = await stat(p)
  return { mtimeMs: s.mtimeMs, isDirectory: s.isDirectory() }
}

// ---------------------------------------------------------------------------
// ProviderUsageFetcher factory
// ---------------------------------------------------------------------------

function codexSignedOut(ctx: UsageFetchContext): ProviderUsageSnapshot {
  return makeUsageSnapshot('openai', {
    updatedAt: ctx.now,
    signedOut: true,
    error: 'Codex is not signed in. Run `codex login`.'
  })
}

/** How `codex login status` says the CLI is signed in, from its output. */
export function codexLoginKind(output: string): 'chatgpt' | 'api-key' | 'signed-out' | null {
  if (/not logged in/i.test(output)) return 'signed-out'
  if (/logged in using an? api key/i.test(output)) return 'api-key'
  if (/logged in/i.test(output)) return 'chatgpt'
  return null
}

export function createCodexUsageFetcher(
  options: CodexUsageFetcherOptions = {}
): ProviderUsageFetcher {
  const readFileFn = options.readFile ?? defaultReadFile
  const listDirFn = options.listDir ?? defaultListDir
  const statFn = options.stat ?? defaultStat
  const run =
    options.runCommand ??
    // Bare name: cliRunner spawns via resolveSpawnTarget, which walks PATHEXT.
    cliRunner('codex', {
      cwdName: 'kleron-codex-usage',
      timeoutMs: CODEX_COMMAND_TIMEOUT_MS
    })

  return {
    brand: 'openai',
    // Gated by `usage.readLogin.codex`: off, Kleron neither runs codex nor reads its logs.
    readsCliLogin: true,
    async fetch(ctx): Promise<ProviderUsageSnapshot> {
      try {
        const status = await run(CODEX_LOGIN_STATUS_ARGV)
        const kind = codexLoginKind(`${status.stdout}\n${status.stderr}`)
        if (kind === 'signed-out') return codexSignedOut(ctx)
        if (!kind) {
          const why =
            !status.ok && status.notInstalled
              ? 'Codex (`codex`) was not found on your PATH.'
              : !status.ok && status.timedOut
                ? '`codex login status` timed out.'
                : '`codex login status` printed an unrecognised format.'
          ctx.log(why)
          return makeUsageSnapshot('openai', { updatedAt: ctx.now, error: why })
        }
        if (kind === 'api-key') {
          return makeUsageSnapshot('openai', {
            updatedAt: ctx.now,
            available: true,
            limitsAvailable: false,
            windows: [],
            source: 'api-key',
            error: null
          })
        }
        return await readSessionLogSnapshot(ctx, listDirFn, statFn, readFileFn)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        ctx.log(`Unexpected error during Codex usage fetch: ${msg}`)
        return makeUsageSnapshot('openai', {
          updatedAt: ctx.now,
          error: msg
        })
      }
    }
  }
}
