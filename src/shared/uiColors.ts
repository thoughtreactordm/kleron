// ---------------------------------------------------------------------------
// Tailwind palette colors registered as Nuxt UI theme colors
// ---------------------------------------------------------------------------
// Nuxt UI components (UBadge, UButton, …) only accept `color` prop values that
// are registered in the theme — by default just the semantic aliases (primary,
// secondary, success, info, warning, error, neutral). To let features like
// workstream badges pick any Tailwind hue, we register the full chromatic
// palette below as theme colors in `electron.vite.config.ts`. Each name maps to
// the Tailwind palette of the same name and gets `--ui-<name>` /
// `--ui-color-<name>-<shade>` CSS variables plus `bg-/text-/ring-<name>`
// compound variants across every color-aware component.
//
// This is the single source of truth — the build config and the renderer
// (see `utils/workstreamColor.ts`) both import it so the two never drift.
// ---------------------------------------------------------------------------

/** Chromatic Tailwind palettes exposed as Nuxt UI component colors. */
export const TAILWIND_PALETTE_COLORS = [
  'red',
  'orange',
  'amber',
  'yellow',
  'lime',
  'green',
  'emerald',
  'teal',
  'cyan',
  'sky',
  'blue',
  'indigo',
  'violet',
  'purple',
  'fuchsia',
  'pink',
  'rose'
] as const

export type TailwindPaletteColor = (typeof TAILWIND_PALETTE_COLORS)[number]

/** Nuxt UI's built-in semantic color aliases (kept registered alongside palettes). */
export const SEMANTIC_COLORS = [
  'primary',
  'secondary',
  'success',
  'info',
  'warning',
  'error'
] as const

/**
 * Full `theme.colors` registration list: semantic aliases + chromatic palettes.
 * `neutral` is always registered by Nuxt UI and is intentionally omitted here.
 */
export const THEME_COLORS: string[] = [...SEMANTIC_COLORS, ...TAILWIND_PALETTE_COLORS]

/**
 * `ui.colors` entries that map each chromatic palette onto itself, so the
 * runtime emits `--ui-<name>` / `--ui-color-<name>-<shade>` variables for them.
 */
export const PALETTE_COLOR_MAP: Record<string, string> = Object.fromEntries(
  TAILWIND_PALETTE_COLORS.map((c) => [c, c])
)
