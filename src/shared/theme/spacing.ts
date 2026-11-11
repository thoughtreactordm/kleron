/**
 * Length tokens, and the panel spacing derived from them.
 *
 * Dockview's `theme.gap` takes a px number, and main needs the mode for the
 * window chrome without reading CSS, so the tokens are parsed here, once, for
 * both processes (spec-spaced-panels S10).
 *
 * The override validator does not check a token's kind, so `lengthPx` is the
 * gate, applied when the theme resolves. It is strict: a non-negative number
 * with `px` or `rem`, or a bare zero, and nothing else. `banana`, `calc(...)`,
 * `em` and unitless non-zero numbers are reported unresolved and the theme's
 * own value is used instead, rather than some guessed length.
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
 * A `length` token value in px, or null when it is not one: a non-negative
 * number with `px` or `rem`, or a bare zero. This is the one grammar every
 * length token is held to, at resolve time (`resolveTheme`) and by every
 * reader, so CSS and code never disagree about what a value means.
 */
export function lengthPx(value: string | undefined): number | null {
  if (value === undefined) return null
  if (BARE_ZERO.test(value)) return 0
  const match = LENGTH.exec(value)
  if (!match) return null
  return Number(match[1]) * (match[2].toLowerCase() === 'rem' ? REM_PX : 1)
}

/**
 * The CSS a valid length token emits, or null when it is invalid.
 *
 * Length tokens are consumed through `calc()` (`--radius-xl:
 * calc(var(--kleron-shape-radius) * 3)`), where a bare `0` is a number rather
 * than a length and takes the whole ladder invalid with it. So zero is written
 * `0px`, and everything else valid is passed through trimmed.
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

/** Spaced mode is derived from the gap, never stored beside it (S2). */
export function isSpaced(tokens: ResolvedTokens): boolean {
  return panelGapPx(tokens) > 0
}

/**
 * The Panel spacing presets (spec §5.9): the Appearance control and the
 * `Panel Spacing: …` palette commands. Each writes its gap as the
 * `shape.panelGap` override; any other gap is a custom value, set in the
 * token editor.
 */
export const PANEL_SPACINGS = [
  { id: 'flush', label: 'Flush', px: 0 },
  { id: 'snug', label: 'Snug', px: 4 },
  { id: 'comfortable', label: 'Comfortable', px: 8 }
] as const

export type PanelSpacing = (typeof PANEL_SPACINGS)[number]['id']
