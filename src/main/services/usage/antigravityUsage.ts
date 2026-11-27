// antigravityUsage.ts — Google Antigravity / Gemini quotas from the language server.
//
// Source: the local Antigravity language_server process via Connect-RPC
// `GetUserStatus`, which surfaces account credits (prompt and flow) and
// per-model quota windows (remainingFraction 0..1 and UTC resetTime).
//
// The fetcher NEVER spawns the language server itself: if no endpoint is live,
// it returns immediately with `notStarted: true`. Polling is strictly passive;
// the user's first real turn starts the server.

import {
  clampPercent,
  describeWindowMinutes,
  makeUsageSnapshot,
  nameTokens,
  sortWindowsByPressure,
  titleCaseWords,
  type ProviderUsageCredits,
  type ProviderUsageSnapshot,
  type ProviderUsageWindow
} from '@shared/providerUsage'
import { isRecord, toEpochMs, type ProviderUsageFetcher, type UsageFetchContext } from './types'

export interface AntigravityServerLike {
  currentEndpoint(): unknown | null
  getUserStatus(endpoint: unknown): Promise<unknown>
  retrieveUserQuotaSummary?(endpoint: unknown): Promise<unknown>
  resolveModelKeySync?(enumValue: string): string | undefined
  /** Loads the model catalog that resolveModelKeySync reads (takes the endpoint; never spawns). */
  getAvailableModels?(endpoint: unknown): Promise<unknown>
}

export interface AntigravityUsageFetcherOptions {
  server: AntigravityServerLike
  /**
   * False when chats run on `agy acp` (WS40-5): the language server, the only
   * source of plan quotas, never starts then, so there is nothing to wait for.
   */
  readable?: () => boolean
}

export interface ParsedAntigravityUserStatus {
  planName: string | null
  windows: ProviderUsageWindow[]
  credits: ProviderUsageCredits[]
  warn: boolean
}

const LOW_FRACTION = 0.1
const LOW_CREDIT_FRACTION = 0.1

/** Humanize a TEAMS_TIER string (e.g. 'TEAMS_TIER_PRO' -> 'Pro'). */
export function humanizeTeamsTier(tier: string): string | null {
  const stripped = tier.replace(/^TEAMS_TIER_/i, '').trim()
  return stripped ? titleCaseWords(stripped) : null
}

function isLowCredit(available: number | null, monthly: number | null): boolean {
  if (typeof available !== 'number' || typeof monthly !== 'number' || monthly <= 0) {
    return false
  }
  return available < monthly * LOW_CREDIT_FRACTION
}

/**
 * Parse a raw GetUserStatus payload into normalized plan, windows, credits, and warning state.
 */
export function parseAntigravityUserStatus(
  raw: unknown,
  server?: AntigravityServerLike
): ParsedAntigravityUserStatus {
  let planName: string | null = null
  const windows: ProviderUsageWindow[] = []
  const credits: ProviderUsageCredits[] = []
  let warn = false

  if (!isRecord(raw)) {
    return { planName, windows, credits, warn }
  }

  // Tolerate wrapped { userStatus: { ... } } or raw status object directly
  const data = isRecord(raw.userStatus) ? raw.userStatus : raw

  const planStatus = isRecord(data.planStatus) ? data.planStatus : undefined
  const planInfo = planStatus && isRecord(planStatus.planInfo) ? planStatus.planInfo : undefined

  // Plan name: prefer planName, fallback to humanized teamsTier
  const rawPlanName =
    typeof planInfo?.planName === 'string' && planInfo.planName.trim()
      ? planInfo.planName.trim()
      : null

  const rawTeamsTier =
    typeof planInfo?.teamsTier === 'string' && planInfo.teamsTier.trim()
      ? planInfo.teamsTier.trim()
      : null

  planName = rawPlanName ?? (rawTeamsTier ? humanizeTeamsTier(rawTeamsTier) : null)

  // Credits: prompt and flow
  const monthlyPrompt =
    typeof planInfo?.monthlyPromptCredits === 'number' &&
    Number.isFinite(planInfo.monthlyPromptCredits)
      ? planInfo.monthlyPromptCredits
      : null

  const availablePrompt =
    typeof planStatus?.availablePromptCredits === 'number' &&
    Number.isFinite(planStatus.availablePromptCredits)
      ? planStatus.availablePromptCredits
      : null

  if (monthlyPrompt !== null || availablePrompt !== null) {
    credits.push({
      label: 'Prompt credits',
      balance: availablePrompt,
      total: monthlyPrompt,
      unit: 'credits'
    })
  }

  const monthlyFlow =
    typeof planInfo?.monthlyFlowCredits === 'number' && Number.isFinite(planInfo.monthlyFlowCredits)
      ? planInfo.monthlyFlowCredits
      : null

  const availableFlow =
    typeof planStatus?.availableFlowCredits === 'number' &&
    Number.isFinite(planStatus.availableFlowCredits)
      ? planStatus.availableFlowCredits
      : null

  if (monthlyFlow !== null || availableFlow !== null) {
    credits.push({
      label: 'Flow credits',
      balance: availableFlow,
      total: monthlyFlow,
      unit: 'credits'
    })
  }

  if (isLowCredit(availablePrompt, monthlyPrompt) || isLowCredit(availableFlow, monthlyFlow)) {
    warn = true
  }

  // Model quotas
  const cascadeData = isRecord(data.cascadeModelConfigData)
    ? data.cascadeModelConfigData
    : undefined
  const clientModelConfigs = Array.isArray(cascadeData?.clientModelConfigs)
    ? cascadeData.clientModelConfigs
    : []

  for (const entry of clientModelConfigs) {
    if (!isRecord(entry)) continue
    const quotaInfo = isRecord(entry.quotaInfo) ? entry.quotaInfo : undefined
    if (
      !quotaInfo ||
      typeof quotaInfo.remainingFraction !== 'number' ||
      !Number.isFinite(quotaInfo.remainingFraction)
    ) {
      continue
    }

    const remainingFraction = quotaInfo.remainingFraction
    if (remainingFraction < LOW_FRACTION) {
      warn = true
    }

    const modelOrAlias = isRecord(entry.modelOrAlias) ? entry.modelOrAlias : undefined
    const enumString =
      typeof modelOrAlias?.model === 'string' && modelOrAlias.model.trim()
        ? modelOrAlias.model.trim()
        : typeof entry.label === 'string' && entry.label.trim()
          ? entry.label.trim()
          : ''

    const label =
      typeof entry.label === 'string' && entry.label.trim() ? entry.label.trim() : enumString

    const percentUsed = clampPercent((1 - remainingFraction) * 100)
    const resetsAt = toEpochMs(quotaInfo.resetTime)

    const rawModelId =
      typeof entry.modelId === 'string' && entry.modelId.trim()
        ? entry.modelId.trim().toLowerCase()
        : null
    const model =
      rawModelId ?? server?.resolveModelKeySync?.(enumString) ?? enumString.toLowerCase()

    windows.push({
      id: enumString,
      label,
      subtitle: 'Model quota',
      percentUsed,
      resetsAt,
      windowMinutes: null,
      model
    })
  }

  return {
    planName,
    windows: sortWindowsByPressure(windows),
    credits,
    warn
  }
}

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
 * The model names a pool covers: its description's list, then its displayName.
 * Full names are kept, not just the family: the server has more than one Gemini
 * pool, and `windowsForModel` picks the pool whose entry names the model with
 * the most tokens. So a listed name (`gemini-flash`, 2) or a named pool
 * (`gemini-4-argon`, 3) still beats the bare family from a displayName
 * (`gemini`, 1). That fallback catches models the list leaves out: the server
 * draws Gemini 4 Hydrogen from "Gemini Models" but lists only Flash and Pro.
 *
 * e.g. "Gemini Models" / "Models within this group: Gemini Flash, Gemini Pro"
 *        -> ['gemini-flash', 'gemini-pro', 'gemini']
 * e.g. "Claude and GPT models" / "Models within this group: Claude Opus, Claude Sonnet, GPT-OSS"
 *        -> ['claude-opus', 'claude-sonnet', 'gpt-oss', 'claude', 'gpt']
 * e.g. displayName "Gemini 4 Argon" (no list) -> ['gemini-4-argon']
 */
function parseAppliesTo(description: unknown, displayName: unknown): string[] {
  const listed =
    typeof description === 'string' && description.includes(':')
      ? poolEntries(description.slice(description.indexOf(':') + 1))
      : []
  const named = typeof displayName === 'string' ? poolEntries(displayName) : []
  return [...new Set([...listed, ...named])]
}

/**
 * Parse a raw RetrieveUserQuotaSummary payload into shared quota pool windows.
 */
export function parseAntigravityQuotaSummary(raw: unknown): ProviderUsageWindow[] {
  if (!isRecord(raw)) return []

  const container = isRecord(raw.response) ? raw.response : raw
  const groups = Array.isArray(container.groups) ? container.groups : []
  const windows: ProviderUsageWindow[] = []

  for (let groupIndex = 0; groupIndex < groups.length; groupIndex++) {
    const group = groups[groupIndex]
    if (!isRecord(group)) continue

    const buckets = Array.isArray(group.buckets) ? group.buckets : []
    const appliesTo = parseAppliesTo(group.description, group.displayName)
    const groupName =
      typeof group.displayName === 'string' && group.displayName.trim()
        ? group.displayName.trim()
        : ''

    for (const bucket of buckets) {
      if (!isRecord(bucket)) continue
      if (
        typeof bucket.remainingFraction !== 'number' ||
        !Number.isFinite(bucket.remainingFraction)
      ) {
        continue
      }

      const windowStr = typeof bucket.window === 'string' ? bucket.window : ''
      const bucketId =
        typeof bucket.bucketId === 'string' && bucket.bucketId.trim()
          ? bucket.bucketId.trim()
          : null
      const id = bucketId ?? `${groupIndex}:${bucket.window}`

      const windowMinutes = windowStr === '5h' ? 300 : windowStr === 'weekly' ? 10080 : null
      const fallbackLabel =
        typeof bucket.displayName === 'string' && bucket.displayName.trim()
          ? bucket.displayName.trim()
          : id
      const described = describeWindowMinutes(windowMinutes, {
        label: fallbackLabel,
        subtitle: String(bucket.window ?? '')
      })
      const subtitle = groupName ? `${groupName} · ${described.subtitle}` : described.subtitle

      const percentUsed = clampPercent((1 - bucket.remainingFraction) * 100)
      const resetsAt = toEpochMs(bucket.resetTime)

      windows.push({
        id,
        label: described.label,
        subtitle,
        percentUsed,
        resetsAt,
        windowMinutes,
        ...(groupName && { pool: groupName }),
        ...(appliesTo.length > 0 && { appliesTo })
      })
    }
  }

  return windows
}

/**
 * Create a ProviderUsageFetcher for the Google Antigravity / Gemini language server.
 */
export function createAntigravityUsageFetcher(
  options: AntigravityUsageFetcherOptions
): ProviderUsageFetcher {
  // The per-model rows take their model key from the server's catalog, which
  // may not be loaded yet on the first poll (opening a chat can start polling
  // before any turn runs). Load it once so those rows never fall back to the
  // raw enum string.
  let catalogRequested = false
  return {
    brand: 'antigravity',
    async fetch(ctx: UsageFetchContext): Promise<ProviderUsageSnapshot> {
      if (options.readable?.() === false) {
        // agy reports no plan quotas, so there are none to show (and none pending).
        return makeUsageSnapshot('antigravity', {
          updatedAt: ctx.now,
          available: false,
          error: null,
          source: 'language-server'
        })
      }
      const endpoint = options.server.currentEndpoint()
      if (endpoint === null || endpoint === undefined) {
        return makeUsageSnapshot('antigravity', {
          updatedAt: ctx.now,
          available: false,
          notStarted: true,
          error: null,
          source: 'language-server'
        })
      }

      try {
        if (!catalogRequested && options.server.getAvailableModels) {
          catalogRequested = true
          await options.server.getAvailableModels(endpoint).catch(() => null)
        }
        const [rawStatus, rawSummary] = await Promise.all([
          options.server.getUserStatus(endpoint),
          Promise.resolve()
            .then(() => options.server.retrieveUserQuotaSummary?.(endpoint))
            .catch(() => null)
        ])
        const {
          planName,
          windows: perModelWindows,
          credits
        } = parseAntigravityUserStatus(rawStatus, options.server)
        const pooledWindows = rawSummary ? parseAntigravityQuotaSummary(rawSummary) : []
        const windows =
          pooledWindows.length > 0 ? sortWindowsByPressure(pooledWindows) : perModelWindows

        return makeUsageSnapshot('antigravity', {
          updatedAt: ctx.now,
          available: true,
          limitsAvailable: windows.length > 0,
          planName,
          windows,
          credits,
          source: 'language-server'
        })
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        ctx.log(`antigravity usage failed: ${message}`)
        return makeUsageSnapshot('antigravity', {
          updatedAt: ctx.now,
          available: false,
          source: 'language-server',
          error: message
        })
      }
    }
  }
}
