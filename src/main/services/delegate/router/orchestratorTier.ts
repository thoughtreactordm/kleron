// orchestratorTier.ts — which tier is the agent calling `kleron_delegate`?
// The peer cap keeps auto-routing one tier below it, so a Sonnet orchestrator
// never auto-delegates to another Sonnet-class model.

import { TIERS, type Tier, type TierLadder } from '../../../../shared/delegate/route'

/**
 * Built-in map for orchestrators that aren't in the ladder, first match wins.
 * Matched against the model part of `brand:model` (Claude CLI aliases like
 * `opus`, gateway ids like `openai/gpt-5-mini`).
 */
const KNOWN_ORCHESTRATORS: ReadonlyArray<[RegExp, Tier]> = [
  // `-mini`, not `mini`: "gemini" ends in it.
  [/haiku|nano|flash|-mini\b/i, 'cheap'],
  [/sonnet|gpt-4/i, 'standard'],
  [/opus|fable|gpt-5|codex|\bo3\b|gemini-[\d.]+-pro/i, 'strong']
]

/**
 * Resolve the caller's `brand:model` to a tier: its ladder tier when the exact
 * id is in the ladder, else the built-in map, else `strong` (unknown callers
 * get the most permissive peer cap: `standard`).
 */
export function resolveOrchestratorTier(
  orchestrator: string | undefined,
  ladder: TierLadder
): Tier {
  const id = orchestrator?.trim()
  if (!id) return 'strong'
  for (const tier of TIERS) {
    if (ladder[tier]?.includes(id)) return tier
  }
  const colon = id.indexOf(':')
  const model = colon >= 0 ? id.slice(colon + 1) : id
  for (const [pattern, tier] of KNOWN_ORCHESTRATORS) {
    if (pattern.test(model)) return tier
  }
  return 'strong'
}
