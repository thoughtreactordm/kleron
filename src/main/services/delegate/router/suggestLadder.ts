// suggestLadder.ts — "Suggest from catalog" (WS23-11): seed a tier ladder from
// what this machine can actually run. A one-shot starting point the user then
// edits; never applied silently.
//
//   local     installed Ollama models, tool-capable first
//   cheap     priced HTTP models (cheapest first), then non-subscription
//   standard  Antigravity and installed CLIs (Claude, Codex, Cursor), keeping
//   strong    brand diversity across each tier without pinning Claude to [0]
//
// HTTP candidates are each catalog's curated featured list (the full catalogs
// are hundreds of models, mostly stale), minus anything that can't call tools
// or has no known price. A known family name (haiku / flash / sonnet / opus /
// gpt-5 …) decides the tier; otherwise the completion price does. Pure and
// electron-free: `delegate/roster.ts` gathers the inputs.

import type { CatalogModelInfo } from '../../../../shared/httpAgentic'
import { TIERS, type Tier, type TierLadder } from '../../../../shared/delegate/route'
import { knownModelTier } from './orchestratorTier'

/** Models per tier; the ladder is a shortlist, not a mirror of the catalog. */
export const SUGGEST_PER_TIER = 3

/** Completion $/M at or under which an unknown family counts as cheap. */
export const CHEAP_MAX_COMPLETION_PER_M = 5
/** …and at or under which it counts as standard; above is strong. */
export const STANDARD_MAX_COMPLETION_PER_M = 20

export interface SuggestLadderInput {
  /** Installed Ollama models. */
  ollama: CatalogModelInfo[]
  /** Keyed HTTP catalogs, in preference order (a model on two keeps the first). */
  catalogs: Array<{ brand: string; models: CatalogModelInfo[]; featured: readonly string[] }>
  /** The Claude CLI (`claude`) is installed. */
  claudeCli?: boolean
  /** The Codex CLI (`codex`) is installed. */
  codexCli?: boolean
  /** The Cursor CLI (`agent`) is installed. */
  cursorCli?: boolean
  /**
   * Non-subscription Antigravity models (Gemini API key or Vertex `agy acp` session).
   * Empty/omitted when Antigravity is disabled or signed in only with a Google subscription.
   */
  antigravity?: ReadonlyArray<{ id: string; name?: string }>
}

const CLAUDE_CLI: ReadonlyArray<[Tier, string]> = [
  ['cheap', 'claude:haiku'],
  ['standard', 'claude:sonnet'],
  ['strong', 'claude:opus']
]

const CODEX_CLI: ReadonlyArray<[Tier, string]> = [
  ['cheap', 'codex:gpt-6-luna'],
  ['standard', 'codex:gpt-6.2-sol'],
  ['strong', 'codex:gpt-6.3-astra']
]

const CURSOR_CLI: ReadonlyArray<[Tier, string]> = [
  ['cheap', 'cursor:gpt-6-luna'],
  ['standard', 'cursor:composer-2.5'],
  ['strong', 'cursor:claude-opus-5-5']
]

interface TierCandidate {
  id: string
  brand: string
  tier: Tier
}

function priceTier(completionPerM: number): Tier {
  if (completionPerM <= CHEAP_MAX_COMPLETION_PER_M) return 'cheap'
  if (completionPerM <= STANDARD_MAX_COMPLETION_PER_M) return 'standard'
  return 'strong'
}

function normalizeCloudTier(tier: Tier | undefined, fallback: Tier): Tier {
  if (!tier || tier === 'local') return fallback
  return tier
}

/**
 * Pick up to `SUGGEST_PER_TIER` ids for one cloud tier: first pass takes one
 * candidate per distinct brand (preserving priced-first order so the cheapest
 * priced HTTP model stays at index 0), second pass fills any remaining slots.
 */
function pickTierShortlist(candidates: readonly TierCandidate[]): string[] {
  const picked: string[] = []
  const seenBrands = new Set<string>()
  const usedIds = new Set<string>()

  for (const c of candidates) {
    if (seenBrands.has(c.brand) || usedIds.has(c.id)) continue
    seenBrands.add(c.brand)
    usedIds.add(c.id)
    picked.push(c.id)
    if (picked.length >= SUGGEST_PER_TIER) return picked
  }

  for (const c of candidates) {
    if (usedIds.has(c.id)) continue
    usedIds.add(c.id)
    picked.push(c.id)
    if (picked.length >= SUGGEST_PER_TIER) return picked
  }

  return picked
}

export function suggestLadder(input: SuggestLadderInput): TierLadder {
  const ladder: TierLadder = { local: [], cheap: [], standard: [], strong: [] }

  // Stable sort keeps install order within each group.
  ladder.local = [...input.ollama]
    .sort((a, b) => Number(b.tools !== false) - Number(a.tools !== false))
    .map((m) => `ollama:${m.id}`)
    .slice(0, SUGGEST_PER_TIER)

  const seen = new Set<string>()
  const http: Array<TierCandidate & { price: number }> = []
  for (const { brand, models, featured } of input.catalogs) {
    const byId = new Map(models.map((m) => [m.id, m]))
    for (const modelId of featured) {
      const m = byId.get(modelId)
      if (!m || seen.has(m.id)) continue
      if (m.tools === false || !m.pricing || m.pricing.completionPerM <= 0) continue
      seen.add(m.id)
      const tier = normalizeCloudTier(knownModelTier(m.id), priceTier(m.pricing.completionPerM))
      http.push({
        id: `${brand}:${m.id}`,
        brand,
        tier,
        price: m.pricing.promptPerM + m.pricing.completionPerM
      })
    }
  }
  http.sort((a, b) => a.price - b.price)

  const unpriced: TierCandidate[] = []
  for (const m of input.antigravity ?? []) {
    const tier = normalizeCloudTier(knownModelTier(m.id), 'standard')
    unpriced.push({ id: `antigravity:${m.id}`, brand: 'antigravity', tier })
  }
  if (input.claudeCli) {
    for (const [tier, id] of CLAUDE_CLI) unpriced.push({ id, brand: 'claude', tier })
  }
  if (input.codexCli) {
    for (const [tier, id] of CODEX_CLI) unpriced.push({ id, brand: 'codex', tier })
  }
  if (input.cursorCli) {
    for (const [tier, id] of CURSOR_CLI) unpriced.push({ id, brand: 'cursor', tier })
  }

  for (const tier of TIERS) {
    if (tier === 'local') continue
    const tierCandidates: TierCandidate[] = [
      ...http.filter((c) => c.tier === tier),
      ...unpriced.filter((c) => c.tier === tier)
    ]
    ladder[tier] = pickTierShortlist(tierCandidates)
  }

  return ladder
}
