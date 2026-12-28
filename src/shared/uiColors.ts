// Registers Tailwind palettes as Nuxt UI theme colors in `electron.vite.config.ts`, since
// components only accept registered `color` values. This file is the single source that both the
// build config and `utils/workstreamColor.ts` import, so they never drift.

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
