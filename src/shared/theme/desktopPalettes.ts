/**
 * KDE and Omarchy palettes, mapped onto the Material roles Noctalia and matugen
 * export so `withNoctaliaColors` applies every desktop source the same way.
 *
 * Both describe only the scheme in use, which lands in the mode its background
 * belongs to. Roles they lack are derived from the background and foreground.
 */

import { clampToGamut, oklch, parseColor, toHex, type Oklch } from './color'
import { contrastRatio } from './contrast'
import type { DesktopPalette, NoctaliaColors } from './noctalia'

/** Mix in OKLab, so a grey toward a tint does not swing through unrelated hues. */
function mix(from: string, to: string, t: number): string {
  const a = parseColor(from)
  const b = parseColor(to)
  if (!a || !b) return from
  const lab = (c: Oklch): [number, number] => [
    c.c * Math.cos((c.h * Math.PI) / 180),
    c.c * Math.sin((c.h * Math.PI) / 180)
  ]
  const [aa, ab] = lab(a)
  const [ba, bb] = lab(b)
  const la = aa + (ba - aa) * t
  const lb = ab + (bb - ab) * t
  return toHex(
    clampToGamut(
      oklch(a.l + (b.l - a.l) * t, Math.hypot(la, lb), (Math.atan2(lb, la) * 180) / Math.PI)
    )
  )
}

/** Whichever candidate reads better on `background`. */
function onColor(background: string, candidates: string[]): string {
  const bg = parseColor(background)
  if (!bg) return candidates[0]
  let best = candidates[0]
  let bestRatio = 0
  for (const candidate of candidates) {
    const color = parseColor(candidate)
    const ratio = color ? contrastRatio(color, bg) : 0
    if (ratio > bestRatio) [best, bestRatio] = [candidate, ratio]
  }
  return best
}

interface DesktopBasics {
  surface: string
  onSurface: string
  primary: string
  onPrimary?: string
  secondary?: string
  error?: string
  onSurfaceVariant?: string
}

/**
 * Container steps walk from the background toward the foreground, which is
 * lighter in dark mode and darker in light mode, as Material's do.
 */
function materialRoles(b: DesktopBasics): NoctaliaColors {
  return {
    primary: b.primary,
    on_primary: b.onPrimary ?? onColor(b.primary, [b.surface, b.onSurface]),
    secondary: b.secondary ?? b.primary,
    error: b.error ?? '#da4453',
    surface: b.surface,
    surface_container_low: mix(b.surface, b.onSurface, 0.04),
    surface_container: mix(b.surface, b.onSurface, 0.08),
    surface_container_high: mix(b.surface, b.onSurface, 0.13),
    on_surface: b.onSurface,
    on_surface_variant: b.onSurfaceVariant ?? mix(b.onSurface, b.surface, 0.2),
    outline: mix(b.onSurface, b.surface, 0.45),
    outline_variant: mix(b.surface, b.onSurface, 0.2),
    inverse_surface: b.onSurface,
    inverse_on_surface: b.surface
  }
}

function placed(colors: NoctaliaColors): DesktopPalette {
  const dark = (parseColor(colors.surface)?.l ?? 0) < 0.6
  return dark ? { light: null, dark: colors } : { light: colors, dark: null }
}

const HEX = /^#[\da-f]{6}$/i

/** `r,g,b` or `r,g,b,a` (KDE) or `#rrggbb`, as `#rrggbb`. */
function kdeColor(value: string | undefined): string | undefined {
  if (!value) return undefined
  const trimmed = value.trim()
  if (HEX.test(trimmed)) return trimmed.toLowerCase()
  const parts = trimmed.split(',').map((part) => Number(part.trim()))
  if (parts.length < 3 || parts.slice(0, 3).some((n) => !Number.isInteger(n) || n < 0 || n > 255))
    return undefined
  return `#${parts
    .slice(0, 3)
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('')}`
}

/** `[Group]` → `key=value`, ignoring `[$e]`-style key flags and sub-groups. */
function parseIni(text: string): Map<string, Map<string, string>> {
  const groups = new Map<string, Map<string, string>>()
  let current: Map<string, string> | null = null
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#') || line.startsWith(';')) continue
    const header = /^\[([^\]]+)\](.*)$/.exec(line)
    if (header) {
      // `[Colors:Window][Inactive]` is a state variant; only the base group counts.
      current = header[2] ? null : new Map()
      if (current) groups.set(header[1], current)
      continue
    }
    const eq = line.indexOf('=')
    if (!current || eq < 0) continue
    current.set(
      line
        .slice(0, eq)
        .replace(/\[.*\]$/, '')
        .trim(),
      line.slice(eq + 1)
    )
  }
  return groups
}

/**
 * `~/.config/kdeglobals`. The window group is the base surface; the selection
 * group is the accent unless Plasma's own `AccentColor` is set.
 */
export function parseKdeGlobals(text: string): DesktopPalette {
  const ini = parseIni(text)
  const get = (group: string, key: string): string | undefined => kdeColor(ini.get(group)?.get(key))
  const surface = get('Colors:Window', 'BackgroundNormal')
  const onSurface = get('Colors:Window', 'ForegroundNormal')
  const primary =
    get('General', 'AccentColor') ??
    get('Colors:Selection', 'BackgroundNormal') ??
    get('Colors:View', 'DecorationFocus')
  if (!surface || !onSurface || !primary) {
    throw new Error(
      'kdeglobals has no complete color scheme. Apply a color scheme in System Settings → Colors, then retry.'
    )
  }
  return placed(
    materialRoles({
      surface,
      onSurface,
      primary,
      onPrimary: get('Colors:Selection', 'ForegroundNormal'),
      secondary: get('Colors:View', 'DecorationHover'),
      error: get('Colors:View', 'ForegroundNegative') ?? get('Colors:Window', 'ForegroundNegative'),
      onSurfaceVariant: get('Colors:Window', 'ForegroundInactive')
    })
  )
}

/**
 * Parsed `~/.config/omarchy/current/theme/colors.toml`: `background`,
 * `foreground`, `accent` and the ANSI `color0`–`color15`.
 */
export function parseOmarchyColors(raw: unknown): DesktopPalette {
  const table = (raw ?? {}) as Record<string, unknown>
  const get = (key: string): string | undefined => {
    const value = table[key]
    return typeof value === 'string' && HEX.test(value.trim())
      ? value.trim().toLowerCase()
      : undefined
  }
  const surface = get('background')
  const onSurface = get('foreground')
  const primary = get('accent')
  if (!surface || !onSurface || !primary) {
    throw new Error(
      'The Omarchy theme has no background, foreground and accent colors. Update Omarchy or pick another theme, then retry.'
    )
  }
  return placed(
    materialRoles({
      surface,
      onSurface,
      primary,
      // ANSI magenta and red; bright variants when the base ones are missing.
      secondary: get('color5') ?? get('color13'),
      error: get('color1') ?? get('color9')
    })
  )
}
