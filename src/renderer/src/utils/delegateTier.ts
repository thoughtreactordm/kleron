// Tier → Nuxt UI semantic color for the delegator router's tier badges
// (settings ladder editor now, the WS23-10 job badge next).

import type { Tier } from '@shared/delegate/route'

export type TierColor = 'success' | 'info' | 'primary' | 'warning'

export const TIER_COLOR: Record<Tier, TierColor> = {
  local: 'success',
  cheap: 'info',
  standard: 'primary',
  strong: 'warning'
}

export const TIER_LABEL: Record<Tier, string> = {
  local: 'Local',
  cheap: 'Cheap',
  standard: 'Standard',
  strong: 'Strong'
}
