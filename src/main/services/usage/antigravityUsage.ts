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

/**
 * Extract normalized model family prefixes from a group's description or displayName.
 *
 * e.g. "Models within this group: Gemini Flash, Gemini Pro" -> ['gemini']
 * e.g. "Models within this group: Claude Opus, Claude Sonnet, GPT-OSS" -> ['claude', 'gptoss']
 */
function parseAppliesTo(description: unknown, displayName: unknown): string[] {
  if (typeof description === 'string' && description.includes(':')) {
    const afterColon = description.slice(description.indexOf(':') + 1)
    const rawEntries = afterColon
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    const seen = new Set<string>()
    const result: string[] = []
    for (const entry of rawEntries) {
      const firstWord = entry.split(/\s+/)[0] || ''
      const normalized = firstWord.toLowerCase().replace(/[^a-z0-9]/g, '')
      if (normalized && !seen.has(normalized)) {
        seen.add(normalized)
        result.push(normalized)
      }
    }
    if (result.length > 0) return result
  }

  if (typeof displayName === 'string') {
    const firstWord = displayName.trim().split(/\s+/)[0] || ''
    const normalized = firstWord.toLowerCase().replace(/[^a-z0-9]/g, '')
    if (normalized) return [normalized]
  }

  return []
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
