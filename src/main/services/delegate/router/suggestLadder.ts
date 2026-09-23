// suggestLadder.ts — "Suggest from catalog" (WS23-11): seed a tier ladder from
// what this machine can actually run. A one-shot starting point the user then
// edits; never applied silently.
//
//   local     installed Ollama models, tool-capable first
//   cheap     Claude CLI `haiku`, then HTTP models by family / price
//   standard  Claude CLI `sonnet`, then …
//   strong    Claude CLI `opus`, then …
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
  /** The Claude CLI is installed: its haiku / sonnet / opus aliases head their tiers. */
  claudeCli: boolean
}

const CLAUDE_CLI: ReadonlyArray<[Tier, string]> = [
  ['cheap', 'claude:haiku'],
  ['standard', 'claude:sonnet'],
  ['strong', 'claude:opus']
]

function priceTier(completionPerM: number): Tier {
  if (completionPerM <= CHEAP_MAX_COMPLETION_PER_M) return 'cheap'
  if (completionPerM <= STANDARD_MAX_COMPLETION_PER_M) return 'standard'
  return 'strong'
}

export function suggestLadder(input: SuggestLadderInput): TierLadder {
  const ladder: TierLadder = { local: [], cheap: [], standard: [], strong: [] }

  // Stable sort keeps install order within each group.
  ladder.local = [...input.ollama]
    .sort((a, b) => Number(b.tools !== false) - Number(a.tools !== false))
    .map((m) => `ollama:${m.id}`)

  if (input.claudeCli) {
    for (const [tier, id] of CLAUDE_CLI) ladder[tier].push(id)
  }

  const seen = new Set<string>()
  const http: Array<{ id: string; tier: Tier; price: number }> = []
  for (const { brand, models, featured } of input.catalogs) {
    const byId = new Map(models.map((m) => [m.id, m]))
    for (const modelId of featured) {
      const m = byId.get(modelId)
      if (!m || seen.has(m.id)) continue
      if (m.tools === false || !m.pricing || m.pricing.completionPerM <= 0) continue
      seen.add(m.id)
      const tier = knownModelTier(m.id) ?? priceTier(m.pricing.completionPerM)
      // `local` is Ollama-only; a family map hit there can't apply to HTTP.
      http.push({
        id: `${brand}:${m.id}`,
        tier: tier === 'local' ? 'cheap' : tier,
        price: m.pricing.promptPerM + m.pricing.completionPerM
      })
    }
  }
  http.sort((a, b) => a.price - b.price)
  for (const c of http) ladder[c.tier].push(c.id)

  for (const tier of TIERS) ladder[tier] = ladder[tier].slice(0, SUGGEST_PER_TIER)
  return ladder
}
