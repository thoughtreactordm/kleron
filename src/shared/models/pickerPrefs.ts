// Pure ordering and filtering helpers for global model picker preferences (WS58).

export const MODEL_PICKER_SETTING_KEYS = {
  favorites: 'models.favorites',
  recent: 'models.recent',
  brandOrder: 'models.brandOrder',
  hiddenBrands: 'models.hiddenBrands'
} as const

/** Fallback catch-all brand key for uncategorized models. Always pinned last and non-hideable. */
export const OTHER_BRAND = 'other'

/** Default maximum number of recently selected models persisted in settings. */
export const DEFAULT_RECENT_MODELS_CAP = 5

/** Canonical display order for provider brands in model pickers (`'other'` stays last). */
export const BRAND_ORDER: readonly string[] = [
  'claude',
  'openai',
  'cursor',
  'openrouter',
  'vercel-gateway',
  'ollama',
  'kimi',
  'antigravity',
  'kiro',
  OTHER_BRAND
]

export interface ResolvedBrandOrder {
  visible: string[]
  hidden: string[]
}

export interface PickerAgentLike {
  readonly id: string
  readonly brand?: string
}

export interface QuickLists<T extends PickerAgentLike = PickerAgentLike> {
  favorites: T[]
  recent: T[]
}

function canonicalBrandIndex(brand: string): number {
  const idx = BRAND_ORDER.indexOf(brand)
  return idx === -1 ? BRAND_ORDER.length : idx
}

/**
 * Resolves the display order and visibility of available brands.
 *
 * - Brands in `customOrder` appear first (dropping stale entries not in `availableBrands`).
 * - Remaining brands append in canonical `BRAND_ORDER` (unknown brands follow in input order).
 * - Brands in `hidden` are moved to `hidden` in resolved order.
 * - `'other'` is never hideable and is always pinned at the bottom of `visible` when present.
 */
export function resolveBrandOrder(
  availableBrands: readonly string[],
  customOrder: readonly string[],
  hidden: readonly string[]
): ResolvedBrandOrder {
  const uniqueAvailable: string[] = []
  const availableSet = new Set<string>()
  for (const brand of availableBrands) {
    if (!brand || availableSet.has(brand)) continue
    availableSet.add(brand)
    uniqueAvailable.push(brand)
  }

  const hasOther = availableSet.has(OTHER_BRAND)
  const nonOtherAvailable = uniqueAvailable.filter((b) => b !== OTHER_BRAND)
  const nonOtherSet = new Set(nonOtherAvailable)

  const ordered: string[] = []
  const placed = new Set<string>()

  for (const brand of customOrder) {
    if (brand === OTHER_BRAND || !nonOtherSet.has(brand) || placed.has(brand)) continue
    placed.add(brand)
    ordered.push(brand)
  }

  const remaining = nonOtherAvailable
    .filter((brand) => !placed.has(brand))
    .sort((a, b) => canonicalBrandIndex(a) - canonicalBrandIndex(b))

  ordered.push(...remaining)

  const hiddenSet = new Set(hidden)
  hiddenSet.delete(OTHER_BRAND)

  const visible: string[] = []
  const hiddenOut: string[] = []

  for (const brand of ordered) {
    if (hiddenSet.has(brand)) {
      hiddenOut.push(brand)
    } else {
      visible.push(brand)
    }
  }

  if (hasOther) {
    visible.push(OTHER_BRAND)
  }

  return { visible, hidden: hiddenOut }
}

/**
 * Records a model selection in the MRU list: moves `modelId` to the front,
 * deduplicates entries, and truncates to `cap` (default 5).
 */
export function recordRecentModel(
  current: readonly string[],
  modelId: string,
  cap = DEFAULT_RECENT_MODELS_CAP
): string[] {
  if (cap <= 0) return []

  const result: string[] = []
  const seen = new Set<string>()

  if (modelId) {
    result.push(modelId)
    seen.add(modelId)
  }

  for (const id of current) {
    if (result.length >= cap) break
    if (!id || seen.has(id)) continue
    seen.add(id)
    result.push(id)
  }

  return result
}

/**
 * Toggles a model ID in the ordered favorites list (removes if present, appends if absent).
 */
export function toggleFavoriteModel(current: readonly string[], modelId: string): string[] {
  if (!modelId) return [...current]
  if (current.includes(modelId)) {
    return current.filter((id) => id !== modelId)
  }
  return [...current, modelId]
}

/**
 * Builds the Quick page's Favorites and Recent lists from the picker's currently available agents:
 * - Filters both lists against `allAgents` (respecting caller-applied picker filters).
 * - Keeps explicitly starred models visible in `favorites`, even if their brand is hidden.
 * - Excludes models from hidden brands from `recent` (`'other'` is never hideable).
 * - Deduplicates any model present in `favorites` out of `recent`.
 */
export function buildQuickLists<T extends PickerAgentLike>(
  allAgents: readonly T[],
  favorites: readonly string[],
  recent: readonly string[],
  hiddenBrands: readonly string[]
): QuickLists<T> {
  const byId = new Map<string, T>()
  for (const agent of allAgents) {
    if (!byId.has(agent.id)) {
      byId.set(agent.id, agent)
    }
  }

  const favoriteAgents: T[] = []
  const favoriteIds = new Set<string>()
  for (const id of favorites) {
    if (favoriteIds.has(id)) continue
    const agent = byId.get(id)
    if (!agent) continue
    favoriteIds.add(id)
    favoriteAgents.push(agent)
  }

  const hiddenSet = new Set(hiddenBrands)
  hiddenSet.delete(OTHER_BRAND)

  const recentAgents: T[] = []
  const seenRecent = new Set<string>()
  for (const id of recent) {
    if (favoriteIds.has(id) || seenRecent.has(id)) continue
    const agent = byId.get(id)
    if (!agent) continue
    const brand = agent.brand ?? OTHER_BRAND
    if (hiddenSet.has(brand)) continue
    seenRecent.add(id)
    recentAgents.push(agent)
  }

  return { favorites: favoriteAgents, recent: recentAgents }
}
