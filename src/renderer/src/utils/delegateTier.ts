// Tier → Nuxt UI semantic color for every delegator tier badge: the Routing ladder and
// profile list, and the job route badge in chat. Strong is red (RS13): the costly tier.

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
