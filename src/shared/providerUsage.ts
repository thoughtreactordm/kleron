// ---------------------------------------------------------------------------
// Provider usage — subscription quota / credit snapshots per agent brand.
// ---------------------------------------------------------------------------
// The chat HUD already shows per-turn token and cost figures from the stream
// parser. This module is the contract for the *account-level* picture: how much
// of a plan's rolling windows (Claude 5-hour session + 7-day weekly, Codex
// primary/secondary windows, Antigravity per-model quotas, Cursor monthly
// requests) is used, and the credit balance for key-based gateways (OpenRouter,
// Vercel AI Gateway, Kimi). Every provider is normalized into ONE shape so the
// renderer never branches on brand to draw a bar.
//
// Windows are always expressed as percent USED (0–100) with an absolute reset
// time in unix milliseconds. Providers that report "remaining" fractions or
// reset-in-seconds are converted by their fetcher, never by the UI.
// ---------------------------------------------------------------------------

import type { AgentBrand } from './adapters/types'
import type { SecretSettingKey } from './settings/secrets'
import type { SettingsSchema } from './settings/types'

/** One rolling quota window (or per-model quota) on a provider account. */
export interface ProviderUsageWindow {
  /** Stable id within the brand, e.g. `five_hour`, `seven_day`, `primary`, or a model key. */
  id: string
  /** Short label for the HUD chip: `Session`, `Weekly`, `Weekly (Opus)`, `Monthly`, or a model name. */
  label: string
  /** Longer hint for the popover: `5-hour window`, `7-day window`, `Most-constrained model`. */
  subtitle?: string
  /** Percent of the window consumed, clamped to 0–100. */
  percentUsed: number
  /** Unix epoch ms when the window resets, or null when the provider does not say. */
  resetsAt: number | null
  /** Window length in minutes, or null when unknown / not a rolling window. */
  windowMinutes: number | null
  /** For per-model quotas (Antigravity, Claude scoped weekly): the model this window belongs to. */
  model?: string
  /** The provider flags this window as the one currently binding (Claude `limits[].is_active`). */
  active?: boolean
  /**
   * For quota pools shared by several models (Antigravity's "Gemini models",
   * "Gemini 4 Argon", and "Claude and GPT models"): the model names the pool
   * covers, as lowercase alphanumeric tokens joined by `-` (e.g. `gemini-flash`,
   * `gemini-4-argon`, `gpt-oss`). A model belongs to the pool when every token
   * of an entry appears, in order, among its id's tokens; see `windowsForModel`.
   */
  appliesTo?: string[]
  /** Display name of the pool this window belongs to, e.g. `Gemini models`. */
  pool?: string
  /**
   * The window belongs to the provider's own pool (Antigravity's Gemini models,
   * not its Claude and GPT pool), which the bottom bar headlines.
   */
  primary?: boolean
}

/** A prepaid or metered balance, for brands billed by credit instead of by window. */
export interface ProviderUsageCredits {
  /** e.g. `Credits`, `Key limit`, `Prompt credits`. */
  label: string
  /** Remaining balance in `unit`, or null when the provider reports "unlimited"/unknown. */
  balance: number | null
  /** Total allotment in `unit` when known (lets the UI draw a bar). */
  total?: number | null
  /** `usd` means a money amount in major units (dollars, not cents); `currency` names it when not USD. */
  unit: 'usd' | 'credits' | 'requests' | 'tokens'
  unlimited?: boolean
  /** ISO 4217 code for a money amount, when the provider reports one. Absent means USD. */
  currency?: string
  /**
   * Amount spent this period, for metered spend against a cap (Claude extra
   * usage). When set, the UI shows spent-of-limit instead of the balance left.
   */
  spent?: number | null
}

/** Where a snapshot's numbers came from — surfaced in the popover for trust. */
export type ProviderUsageSource =
  'oauth-api' | 'session-log' | 'api-key' | 'ide-state' | 'cli-command' | 'none'

/** The normalized account-level usage picture for one agent brand. */
export interface ProviderUsageSnapshot {
  brand: AgentBrand
  /** True when the numbers describe a live, signed-in account. */
  available: boolean
  /** True when at least one rolling window is present. */
  limitsAvailable: boolean
  /** No credentials found for this brand on this machine. */
  signedOut?: boolean
  /** Nothing readable until the brand runs once (Claude's login awaiting refresh). */
  notStarted?: boolean
  /** The brand has no metering at all (Ollama). The HUD renders nothing. */
  unmetered?: boolean
  /**
   * The user turned off reading this brand's CLI login (`USAGE_LOGIN_SETTING`),
   * so nothing was read or sent. Not a sign-in state: the account may be fine.
   */
  readingOff?: boolean
  /** Plan or tier name when the provider reports one (`Pro`, `Max`, `plus`, `TEAMS_TIER_PRO`). */
  planName: string | null
  /** The plan the account seems to have now, when `planName` is out of date until a new sign-in. */
  planChangedTo?: string
  windows: ProviderUsageWindow[]
  credits: ProviderUsageCredits[]
  source: ProviderUsageSource
  /** Human-readable failure; the last good windows may still be present alongside it. */
  error: string | null
  /** Unix epoch ms when this snapshot was produced. */
  updatedAt: number
  /** Provider status page for the popover footer. */
  statusUrl: string | null
}

/** IPC channel names shared by main handlers, preload, and the renderer store. */
export const USAGE_IPC = {
  /** invoke(brand) → cached snapshot (fetching once if none). */
  get: 'usage:get',
  /** invoke() → every cached snapshot. */
  getAll: 'usage:getAll',
  /** invoke(brand) → fresh snapshot, bypassing the cache. */
  refresh: 'usage:refresh',
  /** invoke(brand) → wake the brand's poller because the user just used it. */
  activity: 'usage:activity',
  /** invoke() → cheap local sign-in check for brands with nothing cached yet. */
  probeSignIn: 'usage:probeSignIn',
  /**
   * invoke(brands) → keep these brands' pollers awake without chat activity,
   * for the bottom-bar readout. Replaces the previous set; [] turns it off.
   */
  background: 'usage:background',
  /** main → renderer push of one snapshot. */
  update: 'usage:update'
} as const

/** Percent-used thresholds shared by the HUD bar and the popover text. */
export const USAGE_WARN_PCT = 50
export const USAGE_DANGER_PCT = 80

/** Nuxt UI color token for a percent-used value. */
export function usageColor(percentUsed: number): 'success' | 'warning' | 'error' {
  if (percentUsed >= USAGE_DANGER_PCT) return 'error'
  if (percentUsed >= USAGE_WARN_PCT) return 'warning'
  return 'success'
}

/** Clamp a number into 0–100, mapping NaN/undefined to 0. */
export function clampPercent(value: number | null | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  return Math.min(100, Math.max(0, value))
}

const APPROXIMATE_WINDOW_TOLERANCE = 0.05

function isApproximately(actual: number, expected: number): boolean {
  return (
    actual >= expected * (1 - APPROXIMATE_WINDOW_TOLERANCE) &&
    actual <= expected * (1 + APPROXIMATE_WINDOW_TOLERANCE)
  )
}

export const FIVE_HOURS_MIN = 5 * 60
export const SEVEN_DAYS_MIN = 7 * 24 * 60

export const KNOWN_WINDOWS: Record<string, { label: string; subtitle: string; minutes: number }> = {
  five_hour: { label: 'Session', subtitle: '5-hour window', minutes: FIVE_HOURS_MIN },
  seven_day: { label: 'Weekly', subtitle: '7-day window', minutes: SEVEN_DAYS_MIN },
  seven_day_opus: {
    label: 'Weekly (Opus)',
    subtitle: '7-day window, Opus only',
    minutes: SEVEN_DAYS_MIN
  },
  seven_day_sonnet: {
    label: 'Weekly (Sonnet)',
    subtitle: '7-day window, Sonnet only',
    minutes: SEVEN_DAYS_MIN
  },
  seven_day_oauth_apps: {
    label: 'Weekly (apps)',
    subtitle: '7-day window, connected apps',
    minutes: SEVEN_DAYS_MIN
  }
}

/**
 * Derive the conventional label for a rolling window from its length. Providers
 * that expose `window_minutes` (Codex) change window lengths per plan tier, so the
 * label is computed, never assumed from the slot name.
 */
export function describeWindowMinutes(
  minutes: number | null,
  fallback: { label: string; subtitle: string } = { label: 'Usage', subtitle: 'Usage window' }
): { label: string; subtitle: string } {
  if (minutes == null || !Number.isFinite(minutes) || minutes <= 0) return fallback
  if (isApproximately(minutes, 5 * 60)) return { label: 'Session', subtitle: '5-hour window' }
  if (isApproximately(minutes, 24 * 60)) return { label: 'Daily', subtitle: '24-hour window' }
  if (isApproximately(minutes, 7 * 24 * 60)) return { label: 'Weekly', subtitle: '7-day window' }
  if (isApproximately(minutes, 30 * 24 * 60)) return { label: 'Monthly', subtitle: '30-day window' }
  if (isApproximately(minutes, 365 * 24 * 60))
    return { label: 'Annual', subtitle: '365-day window' }
  if (minutes >= 60 && minutes % 60 === 0) {
    return { label: `${minutes / 60}h`, subtitle: `${minutes / 60}-hour window` }
  }
  return { label: `${minutes}m`, subtitle: `${minutes}-minute window` }
}

/**
 * The window's length as a terse tag for tight spaces (the bottom bar): `5h`,
 * `7d`, `30d`. Falls back to the label when the window has no known length.
 */
export function compactWindowLabel(
  win: Pick<ProviderUsageWindow, 'label' | 'windowMinutes'>
): string {
  const m = win.windowMinutes
  if (m == null || !Number.isFinite(m) || m <= 0) return win.label
  if (m >= 24 * 60) return `${Math.round(m / (24 * 60))}d`
  if (m >= 60) return `${Math.round(m / 60)}h`
  return `${Math.round(m)}m`
}

/**
 * The windows the bottom bar shows for a brand: the session (shortest) window
 * and the most pressured longer one (usually a weekly cap). Either may be
 * missing; a provider metering only per model yields just the session pick.
 * When the provider flags a primary pool, both come from it, so another pool's
 * weekly cap never stands in for the provider's own.
 */
export function headlineWindows(allWindows: readonly ProviderUsageWindow[]): {
  session: ProviderUsageWindow | null
  long: ProviderUsageWindow | null
} {
  const windows = allWindows.some((w) => w.primary)
    ? allWindows.filter((w) => w.primary)
    : allWindows
  const session = sessionWindowFor(windows)
  const sessionMinutes = session?.windowMinutes ?? 0
  const long =
    sortWindowsByPressure(windows).find(
      (w) => w !== session && (w.windowMinutes ?? 0) > sessionMinutes
    ) ?? null
  return { session, long }
}

/**
 * Convert snake_case or underscore-separated identifiers to Title Case words.
 * e.g. 'five_hour' -> 'Five Hour', 'PRO' -> 'Pro'
 */
export function titleCaseWords(id: string): string {
  return id
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

/**
 * Compact countdown to a reset: `now`, `35m`, `4h 12m`, `2d 3h`. Null when the
 * provider gave no reset time.
 */
export function formatResetCountdown(resetsAt: number | null, now: number): string | null {
  if (resetsAt == null) return null
  const diffMs = resetsAt - now
  if (diffMs <= 0) return 'now'
  const totalMinutes = Math.floor(diffMs / 60_000)
  const days = Math.floor(totalMinutes / (24 * 60))
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60)
  const minutes = totalMinutes % 60
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${minutes}m`
  return `${Math.max(1, minutes)}m`
}

/**
 * A money amount in `currency` (ISO 4217, default USD): the currency's own
 * decimals under 100 (two for USD, none for JPY), whole units with grouping
 * from 100 up. An unknown code falls back to the bare number and the code,
 * rather than throwing.
 */
export function formatMoney(amount: number, currency = 'USD', locale?: string): string {
  const whole = Math.abs(amount) >= 100
  const code = currency.toUpperCase()
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: code,
      ...(whole && { minimumFractionDigits: 0, maximumFractionDigits: 0 })
    }).format(amount)
  } catch {
    return `${amount.toFixed(whole ? 0 : 2)} ${code}`
  }
}

/**
 * One credit line for the popover: spent of the cap for metered spend
 * (`$12.50 spent of $40.00`), otherwise the balance left (`$37.50 of $50.00`).
 */
export function formatCredit(c: ProviderUsageCredits, locale?: string): string {
  const format = (value: number): string =>
    c.unit === 'usd'
      ? formatMoney(value, c.currency, locale)
      : value.toLocaleString(locale, { maximumFractionDigits: 2 })
  if (c.spent != null) {
    if (c.unlimited) return `${format(c.spent)} spent · unlimited`
    if (c.total != null && c.total > 0) return `${format(c.spent)} spent of ${format(c.total)}`
    return `${format(c.spent)} spent`
  }
  if (c.unlimited) return 'unlimited'
  if (c.balance == null) return '—'
  const amount = c.unit === 'usd' ? format(c.balance) : `${format(c.balance)} ${c.unit}`
  if (c.total != null && c.total > 0) return `${amount} of ${format(c.total)}`
  return amount
}

/**
 * One credit line in a few characters, for the bottom bar: the balance left
 * (`$37.50 left`, `1.2K credits left`) or the spend on a metered cap
 * (`$12.50 spent`). `percentUsed` is set when the total is known, so the
 * caller can colour a draining balance. Null when there is nothing to show.
 */
export function compactCredit(
  c: ProviderUsageCredits,
  locale?: string
): { text: string; percentUsed: number | null } | null {
  const amount = (value: number): string =>
    c.unit === 'usd'
      ? formatMoney(value, c.currency, locale)
      : `${value.toLocaleString(locale, { notation: 'compact', maximumFractionDigits: 1 })} ${c.unit}`
  const total = c.total != null && c.total > 0 ? c.total : null
  if (c.spent != null) {
    return {
      text: `${amount(c.spent)} spent`,
      percentUsed: total && !c.unlimited ? clampPercent((c.spent / total) * 100) : null
    }
  }
  if (c.unlimited) return { text: 'unlimited', percentUsed: null }
  if (c.balance == null) return null
  return {
    text: `${amount(c.balance)} left`,
    percentUsed: total ? clampPercent((1 - c.balance / total) * 100) : null
  }
}

/**
 * How far through the window we are, 0–100, or null when the window has no
 * known length or reset time. Used for the pacing marker: usage ahead of the
 * elapsed fraction means the budget will run out before the reset.
 */
export function windowPercentElapsed(win: ProviderUsageWindow, now: number): number | null {
  if (win.resetsAt == null || win.windowMinutes == null || win.windowMinutes <= 0) return null
  const durationMs = win.windowMinutes * 60_000
  const startMs = win.resetsAt - durationMs
  return clampPercent(((now - startMs) / durationMs) * 100)
}

/** True when the window is being consumed faster than time is elapsing. */
export function isOverPacing(win: ProviderUsageWindow, now: number): boolean {
  const elapsed = windowPercentElapsed(win, now)
  return elapsed != null && win.percentUsed > elapsed
}

/**
 * Windows as of `now`: a window whose reset time has passed has reset, so it
 * shows as unused even if the provider still reports the old figure. Seen live:
 * Antigravity's quota summary kept `remainingFraction: 0` with a reset time in
 * the past for minutes after the quota had actually refreshed.
 */
export function windowsAsOf(
  windows: readonly ProviderUsageWindow[],
  now: number
): ProviderUsageWindow[] {
  return windows.map((w) =>
    w.resetsAt != null && w.resetsAt <= now ? { ...w, percentUsed: 0, resetsAt: null } : w
  )
}

/** Windows ordered by pressure — highest percent used first. Stable for ties. */
export function sortWindowsByPressure(
  windows: readonly ProviderUsageWindow[]
): ProviderUsageWindow[] {
  return windows
    .map((w, i) => ({ w, i }))
    .sort((a, b) => b.w.percentUsed - a.w.percentUsed || a.i - b.i)
    .map(({ w }) => w)
}

/** Lowercase alphanumeric tokens: `Gemini 3.8 Flash (High)` → `['gemini', '3', '8', 'flash', 'high']`. */
export function nameTokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

/**
 * How specifically a pool entry (`gemini-4-argon`) names a model: its token
 * count when every token appears in order among the model's tokens, else 0.
 */
function poolEntryScore(entry: string, modelTokens: readonly string[]): number {
  const want = entry.split('-').filter(Boolean)
  if (!want.length) return 0
  let i = 0
  for (const token of modelTokens) {
    if (token === want[i]) i++
    if (i === want.length) return want.length
  }
  return 0
}

/**
 * The windows that apply to a conversation's model. Pooled windows (those with
 * `appliesTo`) are narrowed to the pool naming the model most specifically, so
 * a Gemini 3.8 Flash chat sees the "Gemini models" pool and not "Gemini 4
 * Argon" or "Claude and GPT models", even though two pools are Gemini.
 * Windows without `appliesTo` always apply. With no model, or a model no pool
 * claims, every window is returned.
 */
export function windowsForModel(
  windows: readonly ProviderUsageWindow[],
  model?: string | null
): ProviderUsageWindow[] {
  if (!model || !windows.some((w) => w.appliesTo?.length)) return [...windows]
  // Drop any `brand:` prefix (`antigravity:gemini-3.8-flash-low`). Only the
  // first colon separates it, as in `parseDelegateId`: the model may hold more.
  const tokens = nameTokens(model.slice(model.indexOf(':') + 1))
  const score = (w: ProviderUsageWindow): number =>
    Math.max(0, ...(w.appliesTo ?? []).map((entry) => poolEntryScore(entry, tokens)))
  const best = Math.max(0, ...windows.map(score))
  if (best === 0) return [...windows]
  return windows.filter((w) => !w.appliesTo?.length || score(w) === best)
}

function matchesModel(win: ProviderUsageWindow, model: string): boolean {
  if (!win.model) return false
  const have = win.model.toLowerCase()
  const needle = model.toLowerCase()
  return have === needle || needle.includes(have)
}

/**
 * The one window the HUD shows inline: the session, meaning the shortest rolling
 * window (Claude's 5-hour, Codex's primary). Longer windows such as weekly caps
 * live in the popover. Duration decides first, so Claude's model-scoped weekly
 * caps never displace the session window for a matching model.
 *
 * Pooled windows are first narrowed to the model's pool (see `windowsForModel`).
 * Providers that meter only per model (older Antigravity servers: every window
 * has a `model` and no length) show the conversation's model, falling back to
 * the most pressured window. Ties on duration go to the matching model, then
 * pressure.
 */
export function sessionWindowFor(
  allWindows: readonly ProviderUsageWindow[] | null | undefined,
  model?: string | null
): ProviderUsageWindow | null {
  if (!allWindows || allWindows.length === 0) return null
  const windows = windowsForModel(allWindows, model)
  const byPressure = sortWindowsByPressure(windows)
  if (windows.every((w) => w.model)) {
    return (model && byPressure.find((w) => matchesModel(w, model))) || byPressure[0]
  }
  const minutes = (w: ProviderUsageWindow): number => w.windowMinutes ?? Number.POSITIVE_INFINITY
  const shortest = Math.min(...byPressure.map(minutes))
  const candidates = byPressure.filter((w) => minutes(w) === shortest)
  return (model && candidates.find((w) => matchesModel(w, model))) || candidates[0]
}

/** Public status pages, for the popover footer. */
export const PROVIDER_STATUS_URLS: Partial<Record<AgentBrand, string>> = {
  claude: 'https://status.anthropic.com',
  openai: 'https://status.openai.com',
  antigravity: 'https://status.cloud.google.com/',
  cursor: 'https://status.cursor.com',
  openrouter: 'https://status.openrouter.ai',
  'vercel-gateway': 'https://www.vercel-status.com',
  kimi: 'https://platform.moonshot.ai'
}

/**
 * How a user signs back in to a brand. Kleron never handles the credentials
 * itself: CLI brands run their own login command in a terminal, key brands
 * point at the key field in Settings.
 */
export type ProviderSignIn =
  { kind: 'cli'; command: string } | { kind: 'api-key'; secret: SecretSettingKey; keysUrl: string }

/**
 * Sign-in remedy per brand with a usage fetcher, in Accounts-list order.
 * CLI commands were verified against each CLI's own `--help`; note Claude's is
 * `claude auth login` — a bare `claude login` starts a chat with "login" as the prompt.
 */
export const PROVIDER_SIGN_IN: Partial<Record<AgentBrand, ProviderSignIn>> = {
  claude: { kind: 'cli', command: 'claude auth login' },
  openai: { kind: 'cli', command: 'codex login' },
  antigravity: { kind: 'cli', command: 'agy login' },
  kiro: { kind: 'cli', command: 'kiro-cli login' },
  openrouter: {
    kind: 'api-key',
    secret: 'openrouter.apiKey',
    keysUrl: 'https://openrouter.ai/keys'
  },
  'vercel-gateway': {
    kind: 'api-key',
    secret: 'vercelGateway.apiKey',
    keysUrl: 'https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fai%2Fapi-keys'
  }
}

/**
 * The switch for each brand whose plan usage runs its CLI on the CLI's own
 * login (`claude -p /usage`, `codex login status`, `agy usage --json`) or reads
 * what that CLI wrote. Off, the brand's fetcher never runs and its
 * snapshot is `readingOff`. Shown on the brand's page in Settings → Providers.
 */
export const USAGE_LOGIN_SETTING = {
  claude: 'usage.readLogin.claude',
  openai: 'usage.readLogin.codex',
  antigravity: 'usage.readLogin.antigravity'
} as const satisfies Partial<Record<AgentBrand, keyof SettingsSchema>>

/** The brand's login-reading switch, or undefined when its usage reads no CLI login. */
export function usageLoginSetting(brand: AgentBrand): keyof SettingsSchema | undefined {
  return (USAGE_LOGIN_SETTING as Partial<Record<AgentBrand, keyof SettingsSchema>>)[brand]
}

/** Build a snapshot with sensible empties so fetchers only fill what they know. */
export function makeUsageSnapshot(
  brand: AgentBrand,
  partial: Partial<Omit<ProviderUsageSnapshot, 'brand'>> & { updatedAt: number }
): ProviderUsageSnapshot {
  const windows = partial.windows ?? []
  return {
    brand,
    available: partial.available ?? false,
    limitsAvailable: partial.limitsAvailable ?? windows.length > 0,
    ...(partial.signedOut != null && { signedOut: partial.signedOut }),
    ...(partial.notStarted != null && { notStarted: partial.notStarted }),
    ...(partial.unmetered != null && { unmetered: partial.unmetered }),
    ...(partial.readingOff != null && { readingOff: partial.readingOff }),
    planName: partial.planName ?? null,
    ...(partial.planChangedTo && { planChangedTo: partial.planChangedTo }),
    windows,
    credits: partial.credits ?? [],
    source: partial.source ?? 'none',
    error: partial.error ?? null,
    updatedAt: partial.updatedAt,
    statusUrl: partial.statusUrl ?? PROVIDER_STATUS_URLS[brand] ?? null
  }
}
