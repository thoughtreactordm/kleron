import { clampToGamut, oklch, parseColor, toHex } from './color'
import { AA_LARGE, AA_NORMAL, contrastRatio } from './contrast'
import type { ThemeOverrides } from './resolve'
import type { ThemeMode } from './themes'

export type ThemeColorSource = 'kleron' | 'noctalia'
export type NoctaliaVersion = 'auto' | 'v4' | 'v5'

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

export interface NoctaliaStatus {
  state: 'disabled' | 'waiting' | 'synced' | 'error' | 'unsupported'
  palette: NoctaliaPalette | null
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
 * Step `text` toward `surface` by `amount`, backing off until it still clears
 * `minContrast` against every background it is read on.
 */
function towardSurface(
  text: string,
  surface: string,
  amount: number,
  minContrast: number,
  backgrounds: string[]
): string {
  const from = parseColor(text)
  const to = parseColor(surface)
  const grounds = backgrounds.map(parseColor)
  if (!from || !to || grounds.some((g) => !g)) return text
  // A near-grey text has no hue worth keeping; borrow the surface's tint.
  const hue = from.c < 0.02 ? to.h : from.h
  for (let t = amount; t > 0; t -= 0.05) {
    const mixed = clampToGamut(
      oklch(from.l + (to.l - from.l) * t, from.c + (to.c - from.c) * t, hue)
    )
    if (grounds.every((g) => contrastRatio(mixed, g!) >= minContrast)) return toHex(mixed)
  }
  return text
}

/** External colors win while syncing; saved typography/shape/motion still apply. */
export function withNoctaliaColors(
  overrides: ThemeOverrides,
  palette: NoctaliaPalette | null,
  mode: ThemeMode
): ThemeOverrides {
  if (!palette) return overrides
  const c = palette[mode]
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
    // labels, so muted and dimmed step down toward the surface. Muted keeps
    // AA for body text and dimmed AA-large (contrast.ts pairs).
    'text.toned': c.on_surface_variant,
    'text.muted': towardSurface(c.on_surface_variant, c.surface, MUTED_STEP, AA_NORMAL, [
      c.surface,
      c.surface_container_low
    ]),
    'text.dimmed': towardSurface(c.on_surface_variant, c.surface, DIMMED_STEP, AA_LARGE, [
      c.surface
    ]),
    'text.inverted': c.inverse_on_surface,
    // Desktop outlines are too prominent across a dense panel layout. Use
    // surface steps for separators and the softer outline for control edges.
    'border.base': c.surface_container_high,
    'border.muted': c.surface_container,
    'border.accented': c.outline_variant,
    'border.inverted': c.inverse_surface
  }
}
