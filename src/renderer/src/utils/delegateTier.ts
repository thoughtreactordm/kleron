// Maps each delegator tier to a Nuxt UI semantic colour for the Routing ladder, profile list and
// chat job route badge. Strong is red: the costly tier.

import type { Tier } from '@shared/delegate/route'

export type TierColor = 'success' | 'info' | 'primary' | 'error'

export const TIER_COLOR: Record<Tier, TierColor> = {
  local: 'success',
  cheap: 'info',
  standard: 'primary',
  strong: 'error'
}

export const TIER_LABEL: Record<Tier, string> = {
  local: 'Local',
  cheap: 'Cheap',
  standard: 'Standard',
  strong: 'Strong'
}
