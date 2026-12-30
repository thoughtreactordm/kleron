// Labels for context compaction, shared by the timeline divider, its persisted row text and the
// usage HUD.

import type { CompactionTrigger } from '@shared/streamEvents'

/** `142k`, `1.2M`, `900`: token counts as the divider and HUD print them. */
export function formatCompactTokens(tokens: number): string {
  // From 999,500 the k form would round to 1000k.
  if (tokens >= 999_500) return `${(tokens / 1_000_000).toFixed(1)}M`
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`
  return String(tokens)
}

/** `142k → 29k tokens`, or null when either side is unknown. */
export function compactionTokenSpan(preTokens?: number, postTokens?: number): string | null {
  if (preTokens == null || postTokens == null) return null
  return `${formatCompactTokens(preTokens)} → ${formatCompactTokens(postTokens)} tokens`
}

/** `Context compacted · 142k → 29k tokens · auto` (`(detected)` for an inferred one). */
export function compactionLabel(part: {
  trigger: CompactionTrigger
  preTokens?: number
  postTokens?: number
}): string {
  const span = compactionTokenSpan(part.preTokens, part.postTokens)
  if (part.trigger === 'detected') {
    return span ? `Context compacted (detected) · ${span}` : 'Context compacted (detected)'
  }
  return ['Context compacted', span, part.trigger].filter(Boolean).join(' · ')
}
