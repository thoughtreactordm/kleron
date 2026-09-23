// routingPolicy.ts — class × complexity → tier lookup plus the tier arithmetic
// the router clamps with. The table itself lives in shared so the settings UI
// can show it; this module is the only place that interprets it.

import {
  ROUTING_POLICY,
  TIERS,
  type Complexity,
  type TaskClass,
  type Tier
} from '../../../../shared/delegate/route'

export { ROUTING_POLICY }

export function policyTier(taskClass: TaskClass, complexity: Complexity): Tier {
  return ROUTING_POLICY[taskClass][complexity - 1]
}

export function tierIndex(tier: Tier): number {
  return TIERS.indexOf(tier)
}

/** One tier up, saturating at `strong`. */
export function tierUp(tier: Tier): Tier {
  return TIERS[Math.min(tierIndex(tier) + 1, TIERS.length - 1)]
}

/** One tier down, saturating at `local`. */
export function tierDown(tier: Tier): Tier {
  return TIERS[Math.max(tierIndex(tier) - 1, 0)]
}

export function lowerTier(a: Tier, b: Tier): Tier {
  return tierIndex(a) <= tierIndex(b) ? a : b
}

export function higherTier(a: Tier, b: Tier): Tier {
  return tierIndex(a) >= tierIndex(b) ? a : b
}

export function clampTier(tier: Tier, floor: Tier, ceiling: Tier): Tier {
  return lowerTier(higherTier(tier, floor), ceiling)
}

/** Tiers from `from` to `to` inclusive, cheapest first (empty when from > to). */
export function tierRange(from: Tier, to: Tier): Tier[] {
  return TIERS.slice(tierIndex(from), tierIndex(to) + 1)
}
