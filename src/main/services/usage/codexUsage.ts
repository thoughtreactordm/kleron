// ---------------------------------------------------------------------------
// codexUsage.ts — OpenAI Codex subscription windows and token usage.
//
// Kleron brand: 'openai'
//
// Sources:
//   • Source A (HTTP): When OAuth tokens exist in auth.json, polls
//     `GET https://chatgpt.com/backend-api/wham/usage` (unverified endpoint)
//     for subscription rate limit windows and credit balances.
//   • Source B (session-log): Fallback when HTTP fails or is unavailable.
//     Scans the most recent `rollout-*.jsonl` files in
//     `<CODEX_HOME | ~/.codex>/sessions/<year>/<month>/<day>/` from the end
//     backwards for active rate_limits and token_usage telemetry.
//   • API Key: When only `OPENAI_API_KEY` is present (no OAuth tokens),
//     reports source 'api-key' with unmetered / limits unavailable.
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
import {
  fetchJson,
  readJsonFile,
  toEpochMs,
  UsageHttpError,
  type ProviderUsageFetcher,
  type UsageFetchContext
} from './types'

export const CODEX_USAGE_URL = 'https://chatgpt.com/backend-api/wham/usage'

export interface CodexAuthFile {
  OPENAI_API_KEY?: string | null
  tokens?: {
    id_token?: string
    access_token?: string
    refresh_token?: string
    account_id?: string
  }
  last_refresh?: string
}

export interface CodexRateLimitWindow {
  used_percent: number
  window_minutes: number
  resets_at: number
}

export interface CodexRateLimits {
  limit_id?: string
  primary?: CodexRateLimitWindow | null
  secondary?: CodexRateLimitWindow | null
  credits?: {
    has_credits?: boolean
    unlimited?: boolean
    balance?: number | string | null
  } | null
}

export interface ParsedCodexHttpUsage {
  planName: string | null
  windows: ProviderUsageWindow[]
  credits: ProviderUsageCredits[]
}

export interface CodexUsageFetcherOptions {
  readFile?: (path: string) => Promise<string>
  listDir?: (path: string) => Promise<string[]>
  stat?: (path: string) => Promise<{ mtimeMs: number; isDirectory: boolean }>
  enableHttp?: boolean
  /** Kleron's own `Kleron/<version>`, sent instead of posing as the Codex CLI. */
  userAgent?: string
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

export function resolveCodexAuthPath(env: NodeJS.ProcessEnv, homeDir: string): string {
  return join(resolveCodexHome(env, homeDir), 'auth.json')
}

export function resolveCodexSessionsDir(env: NodeJS.ProcessEnv, homeDir: string): string {
  return join(resolveCodexHome(env, homeDir), 'sessions')
}

// ---------------------------------------------------------------------------
// Source A: HTTP endpoint parser
//
// NOTE: This endpoint is UNVERIFIED upstream and may change shape or
// availability. All parsing is defensive so that unexpected responses or
// missing properties are handled gracefully without throwing.
// ---------------------------------------------------------------------------

export function parseCodexUsageHttp(raw: unknown, now: number): ParsedCodexHttpUsage {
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
// Source B: Session log helpers and parsers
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
    const { windows, credits } = parseCodexUsageHttp(
      { rate_limits: rateLimits, credits: rateLimits.credits },
      ctx.now
    )

    return makeUsageSnapshot('openai', {
      updatedAt: ctx.now,
      available: true,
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
    error: 'No Codex usage data found. Use Codex CLI with a ChatGPT subscription to see usage.'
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
    error: `No Codex login found in ${resolveCodexHome(ctx.env, ctx.homeDir)}. Run \`codex login\`.`
  })
}

export function createCodexUsageFetcher(
  options: CodexUsageFetcherOptions = {}
): ProviderUsageFetcher {
  const readFileFn = options.readFile ?? defaultReadFile
  const listDirFn = options.listDir ?? defaultListDir
  const statFn = options.stat ?? defaultStat

  async function readAuth(
    ctx: UsageFetchContext
  ): Promise<{ auth: CodexAuthFile | null; apiKey?: string; accessToken?: string }> {
    const auth = await readJsonFile<CodexAuthFile>(
      resolveCodexAuthPath(ctx.env, ctx.homeDir),
      readFileFn
    )
    return {
      auth,
      apiKey: auth?.OPENAI_API_KEY?.trim(),
      accessToken: auth?.tokens?.access_token?.trim()
    }
  }

  return {
    brand: 'openai',
    readsCliLogin: true,
    async checkSignedOut(ctx) {
      const { auth, apiKey, accessToken } = await readAuth(ctx)
      return !auth || (!accessToken && !apiKey) ? codexSignedOut(ctx) : null
    },
    async fetch(ctx): Promise<ProviderUsageSnapshot> {
      try {
        const { auth, apiKey, accessToken } = await readAuth(ctx)

        if (!auth || (!accessToken && !apiKey)) return codexSignedOut(ctx)

        // API-key-only login (OPENAI_API_KEY set, no tokens)
        if (!accessToken && apiKey) {
          return makeUsageSnapshot('openai', {
            updatedAt: ctx.now,
            available: true,
            limitsAvailable: false,
            windows: [],
            source: 'api-key',
            error: null
          })
        }

        // Source A: HTTP endpoint (when accessToken exists and options.enableHttp !== false)
        if (accessToken && options.enableHttp !== false) {
          try {
            const headers: Record<string, string> = {
              Authorization: `Bearer ${accessToken}`,
              Accept: 'application/json',
              'User-Agent': options.userAgent ?? 'Kleron'
            }
            if (auth.tokens?.account_id?.trim()) {
              headers['chatgpt-account-id'] = auth.tokens.account_id.trim()
            }

            const raw = await fetchJson(ctx, CODEX_USAGE_URL, {
              method: 'GET',
              headers
            })

            const { planName, windows, credits } = parseCodexUsageHttp(raw, ctx.now)
            return makeUsageSnapshot('openai', {
              updatedAt: ctx.now,
              available: true,
              planName,
              windows,
              credits,
              source: 'oauth-api'
            })
          } catch (err) {
            if (err instanceof UsageHttpError && err.status === 401) {
              return makeUsageSnapshot('openai', {
                updatedAt: ctx.now,
                signedOut: true,
                source: 'oauth-api',
                error: 'Codex login expired. Run `codex login`.'
              })
            }
            const msg = err instanceof Error ? err.message : String(err)
            ctx.log(`Codex HTTP usage failed, falling back to session logs: ${msg}`)
          }
        }

        // Source B: Session logs fallback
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
