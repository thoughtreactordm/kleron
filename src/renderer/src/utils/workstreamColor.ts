// ---------------------------------------------------------------------------
// Workstream color tokens → Nuxt UI component colors
// ---------------------------------------------------------------------------
// A workstream's `color` is a Tailwind palette token (e.g. `blue`). These are
// registered as Nuxt UI theme colors (see `src/shared/uiColors.ts` +
// `electron.vite.config.ts`), so a token can be handed straight to a
// `<UBadge :color>` of any variant — no hand-rolled per-color class strings.
// Dots (which aren't badges) read the matching `--ui-<token>` CSS variable.
// Unknown/missing tokens fall back to neutral.
// ---------------------------------------------------------------------------

import { TAILWIND_PALETTE_COLORS } from '@shared/uiColors'

const COLOR_SET = new Set<string>(TAILWIND_PALETTE_COLORS)

/** The supported workstream color tokens, in palette order — for color pickers. */
export const WORKSTREAM_COLORS: string[] = [...TAILWIND_PALETTE_COLORS]

/** Normalize a token to a supported palette color, or `undefined` if unknown. */
function normalize(token: string | undefined): string | undefined {
  const t = token?.toLowerCase()
  return t && COLOR_SET.has(t) ? t : undefined
}

/**
 * Resolve a workstream color token to a Nuxt UI `color` prop value. Falls back
 * to `neutral` so badges always render. Pair with `variant="subtle"` for the
 * soft tinted look used across the kanban surface.
 */
export function workstreamBadgeColor(token: string | undefined): string {
  return normalize(token) ?? 'neutral'
}

/** Inline background style for the small workstream dot (selectors, pickers). */
export function workstreamDotStyle(token: string | undefined): { backgroundColor: string } {
  const c = normalize(token)
  return { backgroundColor: c ? `var(--ui-${c})` : 'var(--ui-color-neutral-400)' }
}
