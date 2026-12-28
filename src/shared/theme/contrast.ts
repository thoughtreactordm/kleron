/**
 * WCAG 2.1 contrast, and the pairs of tokens worth checking. Contrast warns rather than blocks: a
 * user who wants a low-contrast theme gets one, and is told on the row that did it, so contrast is
 * never silently destroyed.
 */

import { parseColor, relativeLuminance, type Oklch } from './color'

/** WCAG 2.1 AA, normal text. */
export const AA_NORMAL = 4.5
/** WCAG 2.1 AA, text at 18.66px bold or 24px regular and above. */
export const AA_LARGE = 3
/** WCAG 2.1 AA, UI component and graphical object boundaries. */
export const AA_NON_TEXT = 3

export type ContrastDemand = 'normal' | 'large' | 'nonText'

const DEMAND_RATIO: Record<ContrastDemand, number> = {
  normal: AA_NORMAL,
  large: AA_LARGE,
  nonText: AA_NON_TEXT
}

/**
 * Composite translucent foregrounds over their background first: contrast belongs to the pair, and
 * `--ui-text-dimmed` at 60% over a dark and a pale surface are two different measurements. Mixing
 * runs on linear-light luminance, not OKLCH coordinates.
 */
function compositeLuminance(foreground: Oklch, background: Oklch): number {
  const fg = relativeLuminance(foreground)
  if (foreground.alpha >= 1) return fg
  const bg = relativeLuminance(background)
  return fg * foreground.alpha + bg * (1 - foreground.alpha)
}

/**
 * The WCAG 2.1 ratio, 1–21. Symmetric: which colour is the text does not change
 * the number, only which one gets composited.
 */
export function contrastRatio(foreground: Oklch, background: Oklch): number {
  const fg = compositeLuminance(foreground, background)
  const bg = relativeLuminance(background)
  const lighter = Math.max(fg, bg)
  const darker = Math.min(fg, bg)
  return (lighter + 0.05) / (darker + 0.05)
}

/** A pair the theme layer promises will stay legible. */
export interface ContrastPair {
  /** Token id of the foreground — text, or a boundary. */
  readonly foreground: string
  /** Token id of the surface it lands on. */
  readonly background: string
  readonly demand: ContrastDemand
  /** Shown in the warning, so it names a place rather than two token ids. */
  readonly where: string
}

export interface ContrastFinding {
  readonly pair: ContrastPair
  readonly ratio: number
  readonly required: number
  /** Which of the two tokens the user most recently moved, when known. */
  readonly blame: string | null
}

/**
 * A pair naming a token the map does not hold is skipped, not reported. Overrides may name tokens
 * a theme has dropped, and a missing token is a gap in the catalog rather than a contrast failure,
 * so reporting it would put the wrong words on the wrong screen.
 */
export function findContrastFailures(
  tokens: ReadonlyMap<string, string>,
  pairs: readonly ContrastPair[],
  changed: ReadonlySet<string> = new Set()
): ContrastFinding[] {
  const findings: ContrastFinding[] = []

  for (const pair of pairs) {
    const fgRaw = tokens.get(pair.foreground)
    const bgRaw = tokens.get(pair.background)
    if (fgRaw === undefined || bgRaw === undefined) continue

    const fg = parseColor(fgRaw)
    const bg = parseColor(bgRaw)
    if (!fg || !bg) continue

    const ratio = contrastRatio(fg, bg)
    const required = DEMAND_RATIO[pair.demand]
    if (ratio >= required) continue

    findings.push({
      pair,
      ratio,
      required,
      blame: changed.has(pair.foreground)
        ? pair.foreground
        : changed.has(pair.background)
          ? pair.background
          : null
    })
  }

  return findings
}

/**
 * A short list of the pairings that actually appear on screen, not the cross product of every text
 * token with every surface. A warning that fires on a pairing no component renders teaches the
 * user to ignore warnings.
 */
export const CONTRAST_PAIRS: readonly ContrastPair[] = [
  {
    foreground: 'text.base',
    background: 'surface.base',
    demand: 'normal',
    where: 'body text on the window background'
  },
  {
    foreground: 'text.highlighted',
    background: 'surface.base',
    demand: 'normal',
    where: 'headings and panel titles'
  },
  {
    foreground: 'text.muted',
    background: 'surface.base',
    demand: 'normal',
    where: 'secondary text — timestamps, paths, metadata'
  },
  {
    foreground: 'text.toned',
    background: 'surface.base',
    demand: 'normal',
    where: 'help text under a setting'
  },
  /*
   * `text.dimmed` is held to body-text AA, not the large-text or exempt bar a disabled state would
   * allow, because placeholder text uses it and placeholders are not exempt. Checked on both
   * surfaces it lands on.
   */
  {
    foreground: 'text.dimmed',
    background: 'surface.base',
    demand: 'normal',
    where: 'placeholder text and hints'
  },
  {
    foreground: 'text.dimmed',
    background: 'surface.elevated',
    demand: 'normal',
    where: 'placeholder text in a popover or the chat composer'
  },
  {
    foreground: 'text.muted',
    background: 'surface.elevated',
    demand: 'normal',
    where: 'secondary text on a raised panel'
  },
  {
    foreground: 'text.base',
    background: 'surface.elevated',
    demand: 'normal',
    where: 'text on a raised panel — a card, a popover, the chat composer'
  },
  {
    foreground: 'text.highlighted',
    background: 'surface.elevated',
    demand: 'normal',
    where: 'a selected row in a list'
  },
  {
    foreground: 'text.muted',
    background: 'surface.muted',
    demand: 'normal',
    where: 'text on a recessed surface — a table header'
  },
  /*
   * The canvas carries the tab strip in both modes, and in spaced mode the titlebar and bottom bar
   * as well.
   */
  {
    foreground: 'text.base',
    background: 'surface.canvas',
    demand: 'normal',
    where: 'the titlebar and bottom bar when panels are spaced'
  },
  {
    foreground: 'text.muted',
    background: 'surface.canvas',
    demand: 'normal',
    where: 'inactive tab labels on the strip'
  },
  {
    foreground: 'text.inverted',
    background: 'surface.inverted',
    demand: 'normal',
    where: 'text on an inverted surface — a tooltip'
  },
  /*
   * `border.accented` is left out: at 1.49:1 in light mode, meeting WCAG 1.4.11's 3:1 would mean
   * mid-grey rules everywhere, because fill and text already identify controls here. Its cost is
   * the faint hovered scrollbar thumb.
   */
  /*
   * The accent tokens, not a step of the ramp. `text-primary` resolves to one
   * colour that differs between light and dark, and checking a fixed step would
   * measure a colour no surface ever shows.
   */
  {
    foreground: 'accent.primary',
    background: 'surface.base',
    demand: 'nonText',
    where: 'the accent — focus rings, the active tab'
  },
  {
    foreground: 'accent.error',
    background: 'surface.base',
    demand: 'nonText',
    where: 'error states'
  },
  {
    foreground: 'accent.success',
    background: 'surface.base',
    demand: 'nonText',
    where: 'passing checks and added lines'
  },
  {
    foreground: 'accent.warning',
    background: 'surface.base',
    demand: 'nonText',
    where: 'permission prompts and dirty state'
  },
  {
    foreground: 'accent.primary',
    background: 'surface.elevated',
    demand: 'nonText',
    where: 'the accent on a raised panel'
  }
]

/**
 * The pairs the shipped defaults deliberately do not meet, such as `border.accented`. Kept as data
 * so a dropped check leaves a trace, and High Contrast is measured against them too, so if the
 * checker breaks the strict run notices.
 */
export const STRICT_CONTRAST_PAIRS: readonly ContrastPair[] = [
  {
    foreground: 'border.accented',
    background: 'surface.base',
    demand: 'nonText',
    where: 'input outlines and the hovered scrollbar thumb'
  }
]
