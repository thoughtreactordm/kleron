// claudeUsage.ts — Claude subscription windows from the OAuth usage endpoint.
//
// Source: the same endpoint the Claude Code CLI polls for `/usage`,
// `GET https://api.anthropic.com/api/oauth/usage`, authenticated with the CLI's
// own OAuth access token. Kleron never refreshes that token itself — the CLI
// rotates it in the background — so a 401 means "run `claude auth login`".
//
// Credentials live where the CLI put them:
//   • macOS: keychain item `Claude Code-credentials` (or the `-<sha256(configDir):8>`
//     scoped variant when CLAUDE_CONFIG_DIR is set); headless logins still write
//     the file below, so the keychain miss always falls back to the file.
//   • everywhere: `<CLAUDE_CONFIG_DIR | ~/.claude>/.credentials.json`.
//
// The CLI only refreshes its access token while it runs, so at boot (after a
// sleep, say) the stored token is often expired while the login is fine. That
// state is "not started", not "signed out": the next Claude turn rotates the
// token and the activity refresh picks it up.
//
// Windows are percent-used with ISO reset times. Known ids get conventional
// labels; unknown ids (Anthropic adds model-specific windows over time) are
// still surfaced with a humanized label so nothing silently disappears.

import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import {
  clampPercent,
  FIVE_HOURS_MIN,
  KNOWN_WINDOWS,
  makeUsageSnapshot,
  SEVEN_DAYS_MIN,
  titleCaseWords,
  type ProviderUsageCredits,
  type ProviderUsageSnapshot,
  type ProviderUsageWindow
} from '@shared/providerUsage'
import {
  fetchJson,
  isRecord,
  readJsonFile,
  toEpochMs,
  UsageHttpError,
  type ProviderUsageFetcher,
  type UsageFetchContext
} from './types'

const execFileAsync = promisify(execFile)

export const CLAUDE_USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'
export const CLAUDE_OAUTH_BETA = 'oauth-2025-04-20'
const KEYCHAIN_SERVICE = 'Claude Code-credentials'

export interface ClaudeCredentials {
  accessToken: string
  subscriptionType?: string
  rateLimitTier?: string
  /** Unix ms when the access token expires, when the CLI recorded it. */
  expiresAt?: number
  /** The CLI stored a refresh token, so an expired access token is recoverable. */
  refreshable?: boolean
  /** Unix ms when the refresh token itself expires, when the CLI recorded it. */
  refreshTokenExpiresAt?: number
}

interface CredentialsFile {
  claudeAiOauth?: {
    accessToken?: string
    refreshToken?: string
    subscriptionType?: string
    rateLimitTier?: string
    expiresAt?: number
    refreshTokenExpiresAt?: number
  }
}

/** `$CLAUDE_CONFIG_DIR` when set, else `~/.claude`. */
export function resolveClaudeConfigDir(env: NodeJS.ProcessEnv, homeDir: string): string {
  const custom = env.CLAUDE_CONFIG_DIR?.trim()
  return custom ? custom : join(homeDir, '.claude')
}

export function resolveClaudeCredentialsPath(env: NodeJS.ProcessEnv, homeDir: string): string {
  return join(resolveClaudeConfigDir(env, homeDir), '.credentials.json')
}

/**
 * Keychain service names to try on macOS, most specific first. A custom config
 * dir scopes the keychain entry instead of moving the file.
 */
export function claudeKeychainServiceNames(env: NodeJS.ProcessEnv): string[] {
  const custom = env.CLAUDE_CONFIG_DIR?.trim()
  if (!custom) return [KEYCHAIN_SERVICE]
  const suffix = createHash('sha256').update(custom).digest('hex').slice(0, 8)
  return [`${KEYCHAIN_SERVICE}-${suffix}`, KEYCHAIN_SERVICE]
}

function fromFileShape(parsed: CredentialsFile | null): ClaudeCredentials | null {
  const oauth = parsed?.claudeAiOauth
  if (!oauth?.accessToken) return null
  return {
    accessToken: oauth.accessToken,
    ...(oauth.subscriptionType && { subscriptionType: oauth.subscriptionType }),
    ...(oauth.rateLimitTier && { rateLimitTier: oauth.rateLimitTier }),
    ...(typeof oauth.expiresAt === 'number' && { expiresAt: oauth.expiresAt }),
    ...(oauth.refreshToken && { refreshable: true }),
    ...(typeof oauth.refreshTokenExpiresAt === 'number' && {
      refreshTokenExpiresAt: oauth.refreshTokenExpiresAt
    })
  }
}

/** Treat a token this close to expiry as expired, so clock skew can't turn it into a 401. */
const TOKEN_EXPIRY_SKEW_MS = 60_000

/**
 * The access token has expired but the CLI can still refresh it: the user is
 * signed in, the CLI just hasn't run since. False when either expiry is unknown.
 */
export function claudeTokenAwaitingRefresh(creds: ClaudeCredentials, now: number): boolean {
  if (creds.expiresAt == null || creds.expiresAt > now + TOKEN_EXPIRY_SKEW_MS) return false
  if (!creds.refreshable) return false
  return creds.refreshTokenExpiresAt == null || creds.refreshTokenExpiresAt > now
}

export interface ClaudeCredentialReaders {
  readFile: (path: string) => Promise<string>
  /** `security find-generic-password -s <service> -w`; rejects when missing. */
  readKeychain: (service: string) => Promise<string>
}

const defaultReaders: ClaudeCredentialReaders = {
  readFile: (p) => readFile(p, 'utf8'),
  readKeychain: async (service) => {
    const { stdout } = await execFileAsync(
      'security',
      ['find-generic-password', '-s', service, '-w'],
      {
        timeout: 5000
      }
    )
    return stdout.trim()
  }
}

/** Locate the CLI's OAuth credentials; null when the user is not logged in. */
export async function readClaudeCredentials(
  ctx: Pick<UsageFetchContext, 'env' | 'homeDir' | 'platform' | 'log'>,
  readers: ClaudeCredentialReaders = defaultReaders
): Promise<ClaudeCredentials | null> {
  if (ctx.platform === 'darwin') {
    for (const service of claudeKeychainServiceNames(ctx.env)) {
      try {
        const raw = await readers.readKeychain(service)
        const creds = fromFileShape(raw ? (JSON.parse(raw) as CredentialsFile) : null)
        if (creds) return creds
      } catch {
        // missing item or unparseable payload → try the next name, then the file
      }
    }
  }
  const parsed = await readJsonFile<CredentialsFile>(
    resolveClaudeCredentialsPath(ctx.env, ctx.homeDir),
    readers.readFile
  )
  return fromFileShape(parsed)
}

/** Windows that only matter when they have been touched; hidden at 0%. */
const MODEL_SPECIFIC_WINDOW_PREFIX = /^seven_day_/

/**
 * The `limits[]` array Anthropic added alongside the legacy top-level windows.
 * It is the accurate picture: it carries model-scoped weekly limits (e.g. a
 * per-model cap that binds before the account-wide weekly does) and flags which
 * one is active. Legacy keys are only used when `limits` is absent.
 */
interface ClaudeLimitEntry {
  kind?: string
  group?: string
  percent?: number
  severity?: string
  resets_at?: string | null
  scope?: {
    model?: { id?: string | null; display_name?: string | null } | null
    surface?: string | null
  } | null
  is_active?: boolean
}

function windowFromLimit(entry: ClaudeLimitEntry, index: number): ProviderUsageWindow | null {
  if (typeof entry.percent !== 'number') return null
  const kind = entry.kind ?? `limit_${index}`
  const group =
    entry.group ??
    (kind.startsWith('session') ? 'session' : kind.startsWith('weekly') ? 'weekly' : '')
  const modelName = entry.scope?.model?.display_name?.trim() || null
  const surface = entry.scope?.surface?.trim() || null
  const scopeSuffix = modelName ?? surface
  const base =
    group === 'session'
      ? KNOWN_WINDOWS.five_hour
      : group === 'weekly'
        ? KNOWN_WINDOWS.seven_day
        : {
            label: titleCaseWords(kind),
            subtitle: `${kind.replace(/_/g, ' ')} window`,
            minutes: null
          }
  return {
    id: scopeSuffix ? `${kind}:${scopeSuffix.toLowerCase()}` : kind,
    label: scopeSuffix ? `${base.label} (${scopeSuffix})` : base.label,
    subtitle: scopeSuffix ? `${base.subtitle}, ${scopeSuffix} only` : base.subtitle,
    percentUsed: clampPercent(entry.percent),
    resetsAt: toEpochMs(entry.resets_at),
    windowMinutes: base.minutes,
    ...(modelName && { model: modelName.toLowerCase() }),
    ...(entry.is_active === true && { active: true })
  }
}

function legacyWindow(
  id: string,
  entry: { utilization?: unknown; resets_at?: unknown }
): ProviderUsageWindow | null {
  if (typeof entry.utilization !== 'number') return null
  const percentUsed = clampPercent(entry.utilization)
  const known = KNOWN_WINDOWS[id]
  // Anthropic ships experiment codenames as top-level keys; without a known
  // meaning they are noise, so only surface them once they carry real usage.
  if (!known && (percentUsed <= 0 || entry.resets_at == null)) return null
  if (MODEL_SPECIFIC_WINDOW_PREFIX.test(id) && percentUsed <= 0) return null
  const words = id.replace(/_/g, ' ')
  const meta = known ?? {
    label: titleCaseWords(id),
    subtitle: `${words} window`,
    minutes: id.startsWith('five_hour')
      ? FIVE_HOURS_MIN
      : id.startsWith('seven_day')
        ? SEVEN_DAYS_MIN
        : null
  }
  return {
    id,
    label: meta.label,
    subtitle: meta.subtitle,
    percentUsed,
    resetsAt: toEpochMs(entry.resets_at),
    windowMinutes: meta.minutes
  }
}

export interface ParsedClaudeUsage {
  windows: ProviderUsageWindow[]
  credits: ProviderUsageCredits[]
}

/**
 * Turn the raw `/api/oauth/usage` body into windows. Prefers the `limits[]`
 * array (session, account-wide weekly, model-scoped weekly, with `is_active`);
 * falls back to the legacy `five_hour` / `seven_day*` objects. `extra_usage`
 * (overage credits) becomes a credit line when enabled.
 */
export function parseClaudeUsage(raw: unknown): ParsedClaudeUsage {
  const windows: ProviderUsageWindow[] = []
  const credits: ProviderUsageCredits[] = []
  if (!isRecord(raw)) return { windows, credits }
  const body = raw

  const limits = Array.isArray(body.limits) ? (body.limits as ClaudeLimitEntry[]) : null
  if (limits && limits.length > 0) {
    limits.forEach((entry, i) => {
      if (!isRecord(entry)) return
      const win = windowFromLimit(entry, i)
      if (win) windows.push(win)
    })
  } else {
    for (const [id, value] of Object.entries(body)) {
      if (id === 'extra_usage' || !isRecord(value)) continue
      const win = legacyWindow(id, value as { utilization?: unknown; resets_at?: unknown })
      if (win) windows.push(win)
    }
  }

  if (isRecord(body.extra_usage) && body.extra_usage.is_enabled === true) {
    credits.push(extraUsageCredit(body.extra_usage))
  }
  return { windows, credits }
}

/**
 * `extra_usage` amounts are minor units (cents for USD): a live response for a
 * $40 limit reads `monthly_limit: 4000, decimal_places: 2`. The response names
 * its own `decimal_places`; 2 is the fallback when it is missing or implausible.
 */
const EXTRA_USAGE_DEFAULT_DECIMALS = 2
const EXTRA_USAGE_MAX_DECIMALS = 4

/**
 * The extra-usage credit line. The balance is subtracted in minor units before
 * converting, so it stays exact. A `null` monthly limit on an enabled account
 * means no cap, as the CLI reads it.
 */
function extraUsageCredit(extra: Record<string, unknown>): ProviderUsageCredits {
  const minor = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) ? value : null
  const limit = minor(extra.monthly_limit)
  const used = minor(extra.used_credits)
  const places = extra.decimal_places
  const decimals =
    typeof places === 'number' &&
    Number.isInteger(places) &&
    places >= 0 &&
    places <= EXTRA_USAGE_MAX_DECIMALS
      ? places
      : EXTRA_USAGE_DEFAULT_DECIMALS
  const minorPerMajor = 10 ** decimals
  const toMajor = (value: number | null): number | null =>
    value == null ? null : value / minorPerMajor
  const currency = typeof extra.currency === 'string' ? extra.currency.trim().toUpperCase() : ''
  return {
    label: 'Extra usage',
    balance: limit != null && used != null ? toMajor(Math.max(0, limit - used)) : null,
    total: toMajor(limit),
    spent: toMajor(used),
    unit: 'usd',
    ...(extra.monthly_limit === null && { unlimited: true }),
    ...(currency && { currency })
  }
}

/** `Max (20x)`-style plan name from what the CLI stored at login. */
export function describeClaudePlan(
  creds: Pick<ClaudeCredentials, 'subscriptionType' | 'rateLimitTier'>
): string | null {
  const type = creds.subscriptionType?.trim()
  if (!type) return null
  const name = type.charAt(0).toUpperCase() + type.slice(1)
  const tier = creds.rateLimitTier?.trim()
  const multiplier = tier?.match(/(\d+)x/i)?.[1]
  return multiplier ? `${name} (${multiplier}x)` : name
}

export interface ClaudeUsageFetcherOptions {
  /** Kleron's own `Kleron/<version>`; the endpoint does not require the CLI's UA. */
  userAgent: string
  readers?: ClaudeCredentialReaders
}

function claudeSignedOut(ctx: UsageFetchContext): ProviderUsageSnapshot {
  return makeUsageSnapshot('claude', {
    updatedAt: ctx.now,
    signedOut: true,
    error: `No Claude Code login found in ${resolveClaudeConfigDir(ctx.env, ctx.homeDir)}. Run \`claude auth login\`.`
  })
}

export function createClaudeUsageFetcher(options: ClaudeUsageFetcherOptions): ProviderUsageFetcher {
  return {
    brand: 'claude',
    readsCliLogin: true,
    async checkSignedOut(ctx) {
      return (await readClaudeCredentials(ctx, options.readers)) ? null : claudeSignedOut(ctx)
    },
    async fetch(ctx): Promise<ProviderUsageSnapshot> {
      const creds = await readClaudeCredentials(ctx, options.readers)
      if (!creds) return claudeSignedOut(ctx)
      const planName = describeClaudePlan(creds)
      // The usage endpoint would 401 on the stale token and read as a sign-out.
      if (claudeTokenAwaitingRefresh(creds, ctx.now)) {
        return makeUsageSnapshot('claude', {
          updatedAt: ctx.now,
          planName,
          source: 'oauth-api',
          notStarted: true,
          error: 'Claude Code refreshes its login on the next turn; usage shows after that.'
        })
      }
      try {
        const raw = await fetchJson(ctx, CLAUDE_USAGE_URL, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${creds.accessToken}`,
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'anthropic-beta': CLAUDE_OAUTH_BETA,
            'User-Agent': options.userAgent
          }
        })
        const { windows, credits } = parseClaudeUsage(raw)
        return makeUsageSnapshot('claude', {
          updatedAt: ctx.now,
          available: true,
          planName,
          windows,
          credits,
          source: 'oauth-api'
        })
      } catch (err) {
        const message =
          err instanceof UsageHttpError
            ? err.status === 401
              ? 'Claude login expired. Run `claude auth login` to refresh it.'
              : err.status === 403
                ? 'The usage API refused this account (403).'
                : err.status === 429
                  ? 'Usage API rate limited (429); will retry later.'
                  : err.message
            : (err as Error).message
        ctx.log(`claude usage failed: ${message}`)
        return makeUsageSnapshot('claude', {
          updatedAt: ctx.now,
          planName,
          source: 'oauth-api',
          error: message,
          ...(err instanceof UsageHttpError && err.status === 401 && { signedOut: true })
        })
      }
    }
  }
}
