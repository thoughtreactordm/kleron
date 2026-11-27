// types.ts — the seam between ProviderUsageService and one fetcher per brand.
//
// A fetcher is a pure-ish function of its context: everything that touches the
// machine (env, home dir, secrets, network) is injected so tests run without a
// network, a home directory, or Electron. Each fetcher module also exports a
// pure `parseX(raw, now)` that turns the provider's raw payload into windows.

import type { AgentBrand } from '@shared/adapters/types'
import { agentBrandLabel } from '@shared/agentBrands'
import { makeUsageSnapshot, type ProviderUsageSnapshot } from '@shared/providerUsage'
import type { SecretSettingKey } from '@shared/settings/secrets'

export interface UsageFetchContext {
  /** Unix epoch ms; fetchers stamp `updatedAt` and compute resets from this. */
  now: number
  env: NodeJS.ProcessEnv
  homeDir: string
  platform: NodeJS.Platform
  fetch: typeof globalThis.fetch
  /** Read an API key from SecretsService; '' when unset. */
  getSecret(key: SecretSettingKey): string
  log(message: string): void
}

export interface ProviderUsageFetcher {
  brand: AgentBrand
  /**
   * The fetcher reads a CLI's saved login (Claude Code, Codex) and sends it to
   * the vendor. The brand's `usage.readLogin.*` switch off means the service
   * never calls it (see `USAGE_LOGIN_SETTING`).
   */
  readsCliLogin?: boolean
  /**
   * Minimum gap between activity-triggered refreshes, for fetchers whose fetch
   * is costly or leaves state behind (Kiro spawns a CLI). Defaults to a minute.
   */
  activityMinGapMs?: number
  /**
   * Minimum gap between background refreshes (the bottom bar polls brands
   * without chat activity). Defaults to the poll interval; costly fetchers ask
   * for a longer one.
   */
  backgroundMinGapMs?: number
  fetch(ctx: UsageFetchContext): Promise<ProviderUsageSnapshot>
  /**
   * Cheap, local, network-free sign-in check (a credential file read), run at
   * startup before the brand's first turn. Returns the signed-out snapshot when
   * there are definitely no credentials, else null — null never means "signed in",
   * only "can't tell without a real fetch". Omit when the check would spawn a
   * process or hit the network.
   */
  checkSignedOut?(ctx: UsageFetchContext): Promise<ProviderUsageSnapshot | null>
}

/** Thrown by {@link fetchJson} for HTTP statuses the caller marked fatal (no retry). */
export class UsageHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly bodyExcerpt?: string
  ) {
    super(message)
    this.name = 'UsageHttpError'
  }
}

export interface FetchJsonOptions {
  /** Network-level retries (fetch rejected). Default 2 → three attempts. */
  retries?: number
  /** Delay between retries. Default 1000 ms (short: polls are background work and tests wait on it). */
  retryDelayMs?: number
  /** Per-request timeout. Default 15 000 ms. */
  timeoutMs?: number
}

const BODY_EXCERPT_MAX_CHARS = 600

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * GET/POST JSON with network retries and a timeout. Non-2xx responses throw a
 * {@link UsageHttpError} carrying the status and a bounded body excerpt so the
 * caller can map 401/403/429 to a user-facing message without retrying.
 */
export async function fetchJson<T = unknown>(
  ctx: Pick<UsageFetchContext, 'fetch' | 'log'>,
  url: string,
  init: RequestInit = {},
  options: FetchJsonOptions = {}
): Promise<T> {
  const retries = options.retries ?? 2
  const retryDelayMs = options.retryDelayMs ?? 1000
  const timeoutMs = options.timeoutMs ?? 15_000

  let lastError: unknown
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await ctx.fetch(url, { ...init, signal: controller.signal })
      const text = await res.text()
      if (!res.ok) {
        throw new UsageHttpError(
          res.status,
          `HTTP ${res.status} from ${new URL(url).host}`,
          text.slice(0, BODY_EXCERPT_MAX_CHARS)
        )
      }
      try {
        return JSON.parse(text) as T
      } catch {
        throw new UsageHttpError(
          res.status,
          `Non-JSON response from ${new URL(url).host}`,
          text.slice(0, BODY_EXCERPT_MAX_CHARS)
        )
      }
    } catch (err) {
      if (err instanceof UsageHttpError) throw err
      lastError = err
      if (attempt < retries) {
        ctx.log(`network error (${(err as Error).message}); retry ${attempt + 1}/${retries}`)
        await sleep(retryDelayMs)
      }
    } finally {
      clearTimeout(timer)
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

/** Read a JSON file, returning null when it is missing or unparseable. */
export async function readJsonFile<T = unknown>(
  path: string,
  readFile: (p: string) => Promise<string>
): Promise<T | null> {
  try {
    // A UTF-8 BOM (Notepad, Windows PowerShell 5.1) makes JSON.parse throw.
    return JSON.parse((await readFile(path)).replace(/^\uFEFF/, '')) as T
  } catch {
    return null
  }
}

/** Unix seconds or ISO string → unix ms, or null when absent/invalid. */
export function toEpochMs(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Heuristic: anything below 10^12 is seconds, not ms.
    return value < 1e12 ? Math.round(value * 1000) : Math.round(value)
  }
  if (typeof value === 'string' && value.trim()) {
    const ms = Date.parse(value)
    return Number.isFinite(ms) ? ms : null
  }
  return null
}

/** Type guard narrowing unknown to a non-null object record. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** A key the provider refused: 401 or 403 means sign in again, not retry. */
export function isKeyRejection(err: unknown): boolean {
  return err instanceof UsageHttpError && (err.status === 401 || err.status === 403)
}

export interface ApiKeyUsageFetcherOptions {
  brand: AgentBrand
  secretKey: SecretSettingKey
  defaultBaseUrl: string
  getBaseUrl?: () => string
  /** Extra request headers (e.g. OpenRouter's attribution headers). */
  headers?: () => Record<string, string>
  /** Fetch and parse; throw a key rejection (401/403) to report a sign-out. */
  request(
    ctx: UsageFetchContext,
    baseUrl: string,
    headers: Record<string, string>
  ): Promise<ProviderUsageSnapshot>
}

/**
 * A fetcher for a brand metered by an API key (OpenRouter, Vercel AI Gateway):
 * owns the missing-key check, the base URL, the auth headers, and the mapping of
 * a rejected key or any other failure to a snapshot, so each brand only brings
 * its request and parser.
 */
export function createApiKeyUsageFetcher(options: ApiKeyUsageFetcherOptions): ProviderUsageFetcher {
  const { brand } = options
  const label = agentBrandLabel(brand)
  return {
    brand,
    async fetch(ctx) {
      const apiKey = ctx.getSecret(options.secretKey)?.trim()
      if (!apiKey) {
        return makeUsageSnapshot(brand, {
          updatedAt: ctx.now,
          signedOut: true,
          source: 'api-key',
          error: `No ${label} API key set (Settings → Providers & Keys).`
        })
      }
      const baseUrl = ((options.getBaseUrl?.() ?? '').trim() || options.defaultBaseUrl).replace(
        /\/+$/,
        ''
      )
      const headers = {
        ...options.headers?.(),
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json'
      }
      try {
        return await options.request(ctx, baseUrl, headers)
      } catch (err) {
        const rejected = isKeyRejection(err)
        const message = rejected
          ? `${label} rejected the API key.`
          : err instanceof Error
            ? err.message
            : String(err)
        ctx.log(`${brand} usage failed: ${message}`)
        return makeUsageSnapshot(brand, {
          updatedAt: ctx.now,
          source: 'api-key',
          error: message,
          ...(rejected && { signedOut: true })
        })
      }
    }
  }
}
