// Phase X — WS-D — capability ladder
// Single source of truth for the tier list and rank function.
// Reference: Charter §3.5 (capability ladder)

import type { CapabilityTier } from '../types/proposeEdit'

/**
 * Canonical tier ordering, lowest to highest blast radius.
 * `architecture` is deferred to Phase X+1 but included for completeness —
 * the engine hard-refuses proposals at this tier.
 */
export const CAPABILITY_TIERS: readonly CapabilityTier[] = [
  'copy',
  'styles',
  'markup',
  'data',
  'logic',
  'architecture'
] as const

const TIER_RANK = new Map<CapabilityTier, number>(
  CAPABILITY_TIERS.map((tier, index) => [tier, index])
)

export function tierRank(tier: CapabilityTier): number {
  return TIER_RANK.get(tier)!
}
