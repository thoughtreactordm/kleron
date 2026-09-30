/**
 * Hex out of the token layer, for the consumers that cannot read a custom
 * property.
 *
 * CodeMirror's `EditorView.theme`, xterm's `ITheme`, Shiki's TextMate theme,
 * the Electron titlebar overlay and the window's `backgroundColor` all take
 * literal colours. Before the token layer they each looked a Tailwind palette
 * name up by hand, which is why a theme could never reach the editor or the
 * terminal. Reading the *resolved* tokens instead means an override of
 * `surface.base` repaints the editor, the terminal and the window together.
 */

import { parseColor, toHex } from './color'
import { TAILWIND_PALETTES } from './palettes'
import type { RampStep, RampSteps } from './ramp'
import { rampTokenId, type ColorRoleId, type ResolvedTokens } from './tokens'

/**
 * Shown for a value that does not parse. A mid grey rather than black, so a
 * broken override reads as wrong rather than as a deliberate dark theme.
 */
const FALLBACK_HEX = '#808080'

function alphaByte(alpha: number): string {
  const clamped = Math.min(1, Math.max(0, alpha))
  return Math.round(clamped * 255)
    .toString(16)
    .padStart(2, '0')
}

/** Any colour the token layer accepts, as `#rrggbb`. */
export function cssToHex(value: string | undefined): string {
  const parsed = value === undefined ? null : parseColor(value)
  return parsed ? toHex(parsed) : FALLBACK_HEX
}

/** Append an alpha byte to a `#rrggbb` → `#rrggbbaa`. */
export function withAlpha(hex: string, alpha: number): string {
  return `${hex.slice(0, 7)}${alphaByte(alpha)}`
}

/** `#rrggbb` → `rgba(r,g,b,a)`, for the APIs that will not take 8-digit hex. */
export function hexToRgba(hex: string, alpha: number): string {
  const channel = (offset: number): number => parseInt(hex.slice(offset, offset + 2), 16)
  return `rgba(${channel(1)},${channel(3)},${channel(5)},${alpha})`
}

/**
 * A named Tailwind palette step as hex — for the syntax palettes and the other
 * deliberately fixed colours that are not theme tokens.
 */
export function paletteHex(name: string, step: RampStep | number): string {
  const palette = TAILWIND_PALETTES[name] as RampSteps | undefined
  return cssToHex(palette?.[String(step) as RampStep])
}

/** Hex accessors over one resolved theme. */
export interface ThemeHex {
  /** A single-colour token (`surface.base`, `accent.primary`, …). */
  token(id: string): string
  tokenAlpha(id: string, alpha: number): string
  /** A step of one of the theme's own ramps. */
  step(role: ColorRoleId, step: RampStep | number): string
  stepAlpha(role: ColorRoleId, step: RampStep | number, alpha: number): string
}

export function themeHex(tokens: ResolvedTokens): ThemeHex {
  const cache = new Map<string, string>()
  const read = (id: string): string => {
    let hex = cache.get(id)
    if (hex === undefined) {
      hex = cssToHex(tokens.get(id))
      cache.set(id, hex)
    }
    return hex
  }
  const stepId = (role: ColorRoleId, step: RampStep | number): string =>
    rampTokenId(role, String(step))

  return {
    token: read,
    tokenAlpha: (id, alpha) => withAlpha(read(id), alpha),
    step: (role, step) => read(stepId(role, step)),
    stepAlpha: (role, step, alpha) => withAlpha(read(stepId(role, step)), alpha)
  }
}
