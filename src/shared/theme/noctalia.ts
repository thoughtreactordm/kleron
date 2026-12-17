import { isLinux } from '../platform'
import { clampToGamut, oklch, parseColor, toHex } from './color'
import { AA_NORMAL, contrastRatio } from './contrast'
import type { ThemeOverrides } from './resolve'
import type { ThemeMode } from './themes'

/** Every source but `kleron` syncs a Linux desktop palette (see `main/theme/noctalia.ts`). */
export type ThemeColorSource = 'kleron' | 'noctalia' | 'matugen' | 'kde' | 'omarchy'
export const THEME_COLOR_SOURCES: readonly ThemeColorSource[] = [
  'kleron',
  'noctalia',
  'matugen',
  'kde',
  'omarchy'
]
export type NoctaliaVersion = 'auto' | 'v4' | 'v5'

/** True while a desktop palette replaces Kleron's colors. */
export function syncsDesktopPalette(source: ThemeColorSource): boolean {
  return isLinux() && source !== 'kleron'
}

/** Versioned, color-only exchange format; never import arbitrary CSS or settings. */
export const NOCTALIA_ROLES = [
  'primary',
  'on_primary',
  'secondary',
  'error',
  'surface',
  'surface_container_low',
  'surface_container',
  'surface_container_high',
  'on_surface',
  'on_surface_variant',
  'outline',
  'outline_variant',
  'inverse_surface',
  'inverse_on_surface'
] as const

export type NoctaliaColors = Record<(typeof NOCTALIA_ROLES)[number], string>
export interface NoctaliaPalette {
  version: 1
  light: NoctaliaColors
  dark: NoctaliaColors
}

/**
 * What a desktop source supplies. Noctalia and matugen fill both modes; KDE
 * and Omarchy describe only the scheme in use, so the other mode is null and
 * keeps the Kleron theme's colors.
 */
export interface DesktopPalette {
  light: NoctaliaColors | null
  dark: NoctaliaColors | null
}

/** Status of whichever desktop source is selected; the name predates the others. */
export interface NoctaliaStatus {
  state: 'disabled' | 'waiting' | 'synced' | 'error' | 'unsupported'
  palette: DesktopPalette | null
  message: string
  palettePath: string
}

export interface NoctaliaSetupResult {
  version: 'v4' | 'v5'
  message: string
}

export function parseNoctaliaPalette(raw: unknown): NoctaliaPalette {
  if (!raw || typeof raw !== 'object' || (raw as NoctaliaPalette).version !== 1) {
    throw new Error('Unsupported Noctalia palette format. Run Set up Noctalia again.')
  }
  const result = { version: 1 } as NoctaliaPalette
  for (const mode of ['light', 'dark'] as const) {
    const colors = (raw as NoctaliaPalette)[mode]
    if (!colors || typeof colors !== 'object') throw new Error(`Missing ${mode} palette.`)
    result[mode] = {} as NoctaliaColors
    for (const role of NOCTALIA_ROLES) {
      const color = colors[role]
      if (typeof color !== 'string' || !/^#[\da-f]{6}$/i.test(color)) {
        throw new Error(`Invalid Noctalia color: ${mode}.${role}. Regenerate the Noctalia theme.`)
      }
      result[mode][role] = color
    }
  }
  return result
}

/** Both template engines support these explicit light/dark Material roles. */
export function noctaliaTemplate(): string {
  const variant = (mode: ThemeMode): Record<string, string> =>
    Object.fromEntries(NOCTALIA_ROLES.map((role) => [role, `{{colors.${role}.${mode}.hex}}`]))
  return (
    JSON.stringify({ version: 1, light: variant('light'), dark: variant('dark') }, null, 2) + '\n'
  )
}

/**
 * How far `muted` and `dimmed` step from `on_surface_variant` toward the
 * surface, in OKLCH. Matches the gaps in the built-in ladders (themes.ts),
 * where muted sits about a quarter and dimmed about half the way from the
 * toned step down to the window.
 */
const MUTED_STEP = 0.3
const DIMMED_STEP = 0.55

/**
 * How much of `surface` the canvas keeps when mixed with black — the tab
 * strip's old `color-mix(in oklab, base p%, black)`, per mode. Material has a
 * `surface_container_lowest`, but adding a role would invalidate every palette
 * file already on disk, and computing the old mix keeps a Noctalia strip
 * exactly where it was (spec-spaced-panels S16).
 */
const CANVAS_MIX: Record<ThemeMode, number> = { light: 0.97, dark: 0.915 }

/**
 * Mixing with black in OKLab scales L, a and b alike, so in OKLCH it scales
 * lightness and chroma and keeps the hue.
 */
function canvasFrom(surface: string, mode: ThemeMode): string {
  const color = parseColor(surface)
  if (!color) return surface
  const p = CANVAS_MIX[mode]
  return toHex(clampToGamut(oklch(color.l * p, color.c * p, color.h)))
}

/**
 * Step `text` toward `surface` by up to `amount`, backing off until the mix
 * still clears AA against every background it is read on. Returns the mix and
 * how far it got (0 when even a small step fails), so a weight above it can sit
 * part-way back.
 */
function towardSurface(
  text: string,
  surface: string,
  amount: number,
  backgrounds: string[]
): { color: string; t: number } {
  const from = parseColor(text)
  const to = parseColor(surface)
  const grounds = backgrounds.map(parseColor)
  if (!from || !to || grounds.some((g) => !g)) return { color: text, t: 0 }
  // A near-grey text has no hue worth keeping; borrow the surface's tint.
  const hue = from.c < 0.02 ? to.h : from.h
  for (let t = amount; t > 0.001; t -= 0.025) {
    const mixed = clampToGamut(
      oklch(from.l + (to.l - from.l) * t, from.c + (to.c - from.c) * t, hue)
    )
    if (grounds.every((g) => contrastRatio(mixed, g!) >= AA_NORMAL)) {
      return { color: toHex(mixed), t }
    }
  }
  return { color: text, t: 0 }
}

/** External colors win while syncing; saved typography/shape/motion still apply. */
export function withNoctaliaColors(
  overrides: ThemeOverrides,
  palette: DesktopPalette | null,
  mode: ThemeMode
): ThemeOverrides {
  const c = palette?.[mode]
  if (!c) return overrides
  // Dimmed goes as far toward the surface as AA allows on the window and a
  // raised panel; muted sits no more than halfway back from it, so the two
  // stay apart when the budget between toned and AA is small.
  const grounds = [c.surface, c.surface_container_low, c.surface_container]
  const dimmed = towardSurface(c.on_surface_variant, c.surface, DIMMED_STEP, grounds)
  const muted = towardSurface(
    c.on_surface_variant,
    c.surface,
    Math.min(MUTED_STEP, dimmed.t / 2),
    grounds
  )
  return {
    ...overrides,
    'color.primary': { mode: 'seed', seed: c.primary },
    'color.secondary': { mode: 'seed', seed: c.secondary },
    'color.error': { mode: 'seed', seed: c.error },
    'color.neutral': { mode: 'seed', seed: c.surface },
    'accent.primary': c.primary,
    'accent.secondary': c.secondary,
    'accent.error': c.error,
    'surface.canvas': canvasFrom(c.surface, mode),
    'surface.base': c.surface,
    'surface.muted': c.surface_container_low,
    'surface.elevated': c.surface_container,
    'surface.accented': c.surface_container_high,
    'surface.inverted': c.inverse_surface,
    'text.base': c.on_surface,
    'text.highlighted': c.on_surface,
    // Material has two text roles for Kleron's five tiers. Mapping all three
    // lower tiers to on_surface_variant left sub-labels as bright as their
    // labels, so muted and dimmed step down toward the surface, each backing
    // off until it keeps AA on the window and on a raised panel (contrast.ts).
    'text.toned': c.on_surface_variant,
    'text.muted': muted.color,
    'text.dimmed': dimmed.color,
    'text.inverted': c.inverse_on_surface,
    // Desktop outlines are too prominent across a dense panel layout. Use
    // surface steps for separators and the softer outline for control edges.
    'border.base': c.surface_container_high,
    'border.muted': c.surface_container,
    'border.accented': c.outline_variant,
    'border.inverted': c.inverse_surface
  }
}
