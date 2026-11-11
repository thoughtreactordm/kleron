/**
 * Panel spacing: the `shape.panelGap` token as a pixel number.
 *
 * Dockview's `theme.gap` takes a px number, and main needs the mode for the
 * window chrome without reading CSS, so the token is parsed here, once, for
 * both processes (spec-spaced-panels S10).
 *
 * The override validator does not check a token's kind, so this parser is the
 * gate. It is strict: a plain number with `px` or `rem`, and nothing else.
 * `banana`, `calc(...)`, `em` and unitless numbers fall back to flush rather
 * than to some guessed gap.
 */

import type { ResolvedTokens } from './tokens'

/** The widest gap allowed. Beyond this the cards stop reading as one layout. */
export const PANEL_GAP_MAX_PX = 24

/** Rem is measured against the browser's 16px root, not the theme's base size. */
const REM_PX = 16

const LENGTH = /^\s*(\d+(?:\.\d+)?|\.\d+)(px|rem)\s*$/i

/** The panel gap in whole px, 0–24. Anything unparseable is 0 (flush). */
export function panelGapPx(tokens: ResolvedTokens): number {
  const match = LENGTH.exec(tokens.get('shape.panelGap') ?? '')
  if (!match) return 0
  const value = Number(match[1]) * (match[2].toLowerCase() === 'rem' ? REM_PX : 1)
  return Math.round(Math.min(Math.max(value, 0), PANEL_GAP_MAX_PX))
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
  const match = LENGTH.exec(tokens.get('shape.radius') ?? '')
  if (!match) return 0
  const value = Number(match[1]) * (match[2].toLowerCase() === 'rem' ? REM_PX : 1)
  return value * PANEL_RADIUS_STEPS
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
