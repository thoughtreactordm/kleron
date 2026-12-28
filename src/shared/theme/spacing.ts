/**
 * Length tokens and the panel spacing derived from them, for both processes. `lengthPx` is the
 * strict gate: a non-negative px or rem number, or a bare zero. Anything else, such as
 * `calc(...)`, `em` or a unitless non-zero number, is unresolved and the theme's own value is
 * used.
 */

import type { ResolvedTokens } from './tokens'

/** The widest gap allowed. Beyond this the cards stop reading as one layout. */
export const PANEL_GAP_MAX_PX = 24

/** Rem is measured against the browser's 16px root, not the theme's base size. */
const REM_PX = 16

const LENGTH = /^\s*(\d+(?:\.\d+)?|\.\d+)(px|rem)\s*$/i

/** `0` alone is a length in CSS, and the natural way to type "none". */
const BARE_ZERO = /^\s*(0+(?:\.0*)?|\.0+)\s*$/

/**
 * A `length` token value in px, or null when it is not one: a non-negative number in px or rem, or
 * a bare zero. This one grammar applies at resolve time and to every reader, so CSS and code agree
 * on what a value means.
 */
export function lengthPx(value: string | undefined): number | null {
  if (value === undefined) return null
  if (BARE_ZERO.test(value)) return 0
  const match = LENGTH.exec(value)
  if (!match) return null
  return Number(match[1]) * (match[2].toLowerCase() === 'rem' ? REM_PX : 1)
}

/**
 * Length tokens are consumed through `calc()`, where a bare `0` is a number rather than a length
 * and invalidates the whole ladder. So zero is written `0px`, and any other valid value is passed
 * through trimmed.
 */
export function normalizeLength(value: string): string | null {
  const px = lengthPx(value)
  if (px === null) return null
  return px === 0 ? '0px' : value.trim()
}

/** The panel gap in whole px, 0–24. Anything unparseable is 0 (flush). */
export function panelGapPx(tokens: ResolvedTokens): number {
  const value = lengthPx(tokens.get('shape.panelGap'))
  if (value === null) return 0
  return Math.round(Math.min(value, PANEL_GAP_MAX_PX))
}

/**
 * The card radius is `--radius-xl`: three of the base radius, per the ladder in
 * `bridge.css`, and the value `PanelHost` gives `--kleron-panel-radius`.
 */
const PANEL_RADIUS_STEPS = 3

/**
 * The spaced card's corner radius in px, for code that cannot read CSS (native
 * views). Unparseable radii are 0, the same rule as the gap.
 */
export function panelRadiusPx(tokens: ResolvedTokens): number {
  return (lengthPx(tokens.get('shape.radius')) ?? 0) * PANEL_RADIUS_STEPS
}

/** Spaced mode is derived from the gap, never stored beside it. */
export function isSpaced(tokens: ResolvedTokens): boolean {
  return panelGapPx(tokens) > 0
}

/**
 * The Panel spacing presets: the Appearance control and the `Panel Spacing: …` palette commands.
 * Each writes its gap as the `shape.panelGap` override; any other gap is a custom value, set in
 * the token editor.
 */
export const PANEL_SPACINGS = [
  { id: 'flush', label: 'Flush', px: 0 },
  { id: 'snug', label: 'Snug', px: 4 },
  { id: 'comfortable', label: 'Comfortable', px: 8 }
] as const

export type PanelSpacing = (typeof PANEL_SPACINGS)[number]['id']
