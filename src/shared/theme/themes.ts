/**
 * The built-in themes, and the mapping that turns two ramps into a full set of
 * surfaces, text weights and borders.
 *
 * A theme is a light variant and a dark variant, not one or the other. `theme.
 * name` picks the theme and `theme.mode` picks the variant, so following the
 * system swaps variants inside the theme the user chose rather than
 * throwing their choice away every sunset.
 *
 * The semantic mapping is shared. Every theme derives its surfaces and text
 * weights from its own neutral ramp by the same rules, which is what makes a
 * new theme two ramps rather than thirty colours — and it is why a theme that
 * wants something specific declares `values` to override just that one token
 * rather than restating the other twenty-nine.
 */

import type { RampSpec } from './ramp'
import { FONT_STACKS, type ColorRoleId } from './tokens'

/**
 * A semantic colour is a step of a ramp, a point part-way from one step toward
 * another (`toward`, `amount` 0–1), or a literal when it is neither.
 */
export type SemanticSource =
  | {
      readonly role: ColorRoleId
      readonly step: string
      readonly toward?: { readonly step: string; readonly amount: number }
    }
  | string

const WHITE = 'oklch(100% 0 0)'
const BLACK = 'oklch(0% 0 0)'

const fontStack = (id: (typeof FONT_STACKS)[number]['id']): string =>
  FONT_STACKS.find((stack) => stack.id === id)!.value

const step = (role: ColorRoleId, s: string): SemanticSource => ({ role, step: s })
const between = (role: ColorRoleId, s: string, to: string, amount: number): SemanticSource => ({
  role,
  step: s,
  toward: { step: to, amount }
})

/**
 * Light. Mirrors what Nuxt UI generates, so moving onto the token layer is a
 * no-op rather than a redesign — except the accents, below.
 */
const LIGHT_MAPPING: Readonly<Record<string, SemanticSource>> = {
  /*
   * Canvas values replace the tab strip's old `color-mix(base p%, black)` and
   * stay within one ramp step of it (spec-spaced-panels §9.1). Light's 97% mix
   * landed on 100 almost exactly.
   */
  'surface.canvas': step('neutral', '100'),
  'surface.base': WHITE,
  'surface.muted': step('neutral', '50'),
  'surface.elevated': step('neutral', '100'),
  'surface.accented': step('neutral', '200'),
  'surface.inverted': step('neutral', '900'),

  /*
   * Nuxt UI's ladder, with the two lowest weights lifted to half steps.
   *
   * Both `dimmed` and `muted` must clear WCAG AA (4.5:1) on the window *and* on
   * a raised panel (WS49-3): placeholder text uses `dimmed` and is not exempt,
   * and on `surface.elevated` (neutral-100) the stock 500 `muted` only reached
   * 4.28–4.54. Whole steps could not do it without either inverting the ladder
   * or shifting every weight a step darker, so the two move part-way toward 600
   * instead and nothing above them changes. Worst case across the built-ins:
   * dimmed 4.70, muted 5.40 — `src/shared/theme/__tests__/contrast.test.ts`
   * holds that line.
   */
  'text.dimmed': between('neutral', '500', '600', 0.2),
  'text.muted': between('neutral', '500', '600', 0.5),
  'text.toned': step('neutral', '600'),
  'text.base': step('neutral', '700'),
  'text.highlighted': step('neutral', '900'),
  'text.inverted': WHITE,

  /*
   * Also Nuxt UI's, also on purpose. `accented` is 1.49:1 against white, which
   * does not meet the 3:1 WCAG 1.4.11 asks of a control boundary — but that
   * clause applies where the boundary is what identifies the control, and this
   * app's inputs are identified by their fill as well. Shipping the hairline is
   * a choice, and it is recorded here rather than implied by a checker that
   * stays quiet.
   */
  'border.muted': step('neutral', '200'),
  'border.base': step('neutral', '200'),
  'border.accented': step('neutral', '300'),
  'border.inverted': step('neutral', '900'),

  /*
   * 700, not the 500 Nuxt UI would use.
   *
   * The warm roles are what force it. Amber at 500 is about 2:1 against white;
   * at 600 it reaches 3.19 on the window but only 2.84 on a raised panel, which
   * fails the same pair on half the surfaces in the app — the kind of
   * almost-passing that a checker exists to catch. 700 clears 4.4 against both
   * surfaces for every role, which also makes it safe where the accent is used
   * as text rather than as a fill.
   */
  'accent.primary': step('primary', '700'),
  'accent.secondary': step('secondary', '700'),
  'accent.success': step('success', '700'),
  'accent.info': step('info', '700'),
  'accent.warning': step('warning', '700'),
  'accent.error': step('error', '700')
}

const DARK_MAPPING: Readonly<Record<string, SemanticSource>> = {
  /*
   * Half a step below the window. Full 950 drops ~7% OKLCH lightness below 900
   * and reads too stark against the panels; halfway back toward 900 keeps the
   * drop closer to light mode's ~3% step while preserving the neutral hue.
   */
  'surface.canvas': between('neutral', '950', '900', 0.5),
  'surface.base': step('neutral', '900'),
  'surface.muted': step('neutral', '800'),
  'surface.elevated': step('neutral', '800'),
  'surface.accented': step('neutral', '700'),
  'surface.inverted': WHITE,

  /* 500 measured 3.04–3.16 on a raised panel; 30% of the way to it from 400 clears 4.5 (worst 4.76). */
  'text.dimmed': between('neutral', '400', '500', 0.3),
  'text.muted': step('neutral', '400'),
  'text.toned': step('neutral', '300'),
  'text.base': step('neutral', '200'),
  'text.highlighted': WHITE,
  'text.inverted': step('neutral', '900'),

  'border.muted': step('neutral', '700'),
  'border.base': step('neutral', '800'),
  'border.accented': step('neutral', '700'),
  'border.inverted': WHITE,

  /* 400 on a dark surface, for the mirror-image reason. */
  'accent.primary': step('primary', '400'),
  'accent.secondary': step('secondary', '400'),
  'accent.success': step('success', '400'),
  'accent.info': step('info', '400'),
  'accent.warning': step('warning', '400'),
  'accent.error': step('error', '400')
}

export const SEMANTIC_MAPPING: Readonly<
  Record<ThemeMode, Readonly<Record<string, SemanticSource>>>
> = {
  light: LIGHT_MAPPING,
  dark: DARK_MAPPING
}

/** The resolved variant, after `system` has been answered. */
export type ThemeMode = 'light' | 'dark'

/**
 * How deep a dark variant's surfaces sit. `default` is the mapping above.
 *
 * Refinements *of* dark rather than themes of their own, because a user who
 * wants a darker window wants it in whichever theme they picked — and they are
 * layered under the theme's own `values` and under overrides, so a theme that
 * pins a surface keeps it. Light ignores the setting outright: dim and true
 * black are meaningless on a pale window.
 */
export type DarkSurface = 'default' | 'dim' | 'oled'

export const DARK_SURFACES: readonly DarkSurface[] = ['default', 'dim', 'oled']

export const DARK_SURFACE_MAPPING: Readonly<
  Record<Exclude<DarkSurface, 'default'>, Readonly<Record<string, SemanticSource>>>
> = {
  /* Every neutral background and border one step deeper. */
  dim: {
    /* The next stop below 950. */
    'surface.canvas': BLACK,
    'surface.base': step('neutral', '950'),
    'surface.muted': step('neutral', '900'),
    'surface.elevated': step('neutral', '900'),
    'surface.accented': step('neutral', '800'),
    'border.muted': step('neutral', '900'),
    'border.base': step('neutral', '900'),
    'border.accented': step('neutral', '800')
  },
  /*
   * True black for the window only. Raised surfaces and borders keep their
   * dark-mode steps so a popover still reads as in front of the window rather
   * than as a hole in it.
   *
   * The canvas is black too, the same as the window. A lifted canvas turns the
   * flush tab strip into a grey band over black panels; in spaced mode the
   * `border.base` outline separates the cards on its own.
   */
  oled: {
    'surface.canvas': BLACK,
    'surface.base': BLACK,
    'border.muted': step('neutral', '800'),
    'border.base': step('neutral', '800')
  }
}

/**
 * Shape, type and motion defaults.
 *
 * Shared by every built-in because they are not what distinguishes a theme —
 * a user who wants square corners wants them in every theme, and that is
 * an override, not a reason to fork a palette. A theme that genuinely needs
 * different geometry still declares it in `values`.
 *
 * `shape.radius` is 0.25rem to match Nuxt UI's own `--ui-radius`, so the
 * built-in themes change nothing that was not already broken.
 */
export const STRUCTURAL_DEFAULTS: Readonly<Record<string, string>> = {
  'shape.radius': '0.25rem',
  /* Flush. Spaced mode is opt-in while it is experimental. */
  'shape.panelGap': '0px',

  'type.baseSize': '1rem',
  'type.heading.family': fontStack('nunito'),
  'type.heading.weight': '600',
  'type.heading.style': 'normal',
  'type.body.family': fontStack('nunito'),
  'type.body.weight': '400',
  'type.body.style': 'normal',
  'type.mono.family': fontStack('space-mono'),
  'type.mono.weight': '400',
  'type.mono.style': 'normal',

  'motion.duration': '150ms',
  'motion.easing': 'cubic-bezier(0.4, 0, 0.2, 1)'
}

export interface ThemeVariant {
  readonly ramps: Readonly<Record<ColorRoleId, RampSpec>>
  /**
   * Applied over the derived semantic mapping and the structural defaults.
   *
   * Takes the same union the mapping does, so a theme can pin a token to a
   * literal *or* move it to a different step of its own ramp. Restricting this
   * to literals would force a theme that only wants `text.base` one step darker
   * to hardcode the colour, which stops being that theme's colour the moment
   * its neutral ramp changes.
   */
  readonly values?: Readonly<Record<string, SemanticSource>>
}

export interface BuiltInTheme {
  readonly id: string
  readonly label: string
  readonly description: string
  readonly light: ThemeVariant
  readonly dark: ThemeVariant
}

const palette = (name: string): RampSpec => ({ mode: 'palette', palette: name })
const seed = (value: string): RampSpec => ({ mode: 'seed', seed: value })

/**
 * The status ramps. Shared by the themes that have no reason to restate them —
 * an error being red is not a stylistic position, and a theme that recoloured
 * it would be trading legibility for coherence.
 */
const STATUS_RAMPS = {
  success: palette('green'),
  info: palette('blue'),
  warning: palette('yellow'),
  error: palette('red')
} as const

/**
 * A theme whose two variants share every ramp — which is most of them. The
 * mapping already moves each role between modes, so a theme only restates a
 * ramp per variant when the colour itself should shift (Nocturne lifts its
 * seeds for dark).
 */
const sameInBothModes = (
  meta: Pick<BuiltInTheme, 'id' | 'label' | 'description'>,
  ramps: Pick<Record<ColorRoleId, RampSpec>, 'primary' | 'secondary' | 'neutral'>
): BuiltInTheme => {
  const variant: ThemeVariant = { ramps: { ...ramps, ...STATUS_RAMPS } }
  return { ...meta, light: variant, dark: variant }
}

const KLERON = sameInBothModes(
  {
    id: 'kleron',
    label: 'Kleron',
    description: 'Amber and sky on a warm stone gray.'
  },
  { primary: palette('amber'), secondary: palette('sky'), neutral: palette('stone') }
)

/**
 * The off-palette one, and the reason it ships in this pass.
 *
 * Its primary sits at hue 197 — between Tailwind's `teal` at 183 and `cyan` at
 * 221, in a gap no shipped ramp occupies — and its neutral is a faintly cool
 * grey rather than a pure or warm one. Neither ramp can be produced by naming a
 * Tailwind palette, so a theme swap that lands correctly here is evidence that
 * the layer bought something real: the token layer is not an alias for Nuxt UI's
 * generated colours, it replaces them.
 */
const NOCTURNE: BuiltInTheme = {
  id: 'nocturne',
  label: 'Nocturne',
  description: 'Cold verdigris on a blue-shifted gray.',
  light: {
    ramps: {
      primary: seed('oklch(64% 0.115 197)'),
      secondary: seed('oklch(62% 0.13 268)'),
      neutral: seed('oklch(62% 0.014 235)'),
      ...STATUS_RAMPS
    }
  },
  dark: {
    ramps: {
      primary: seed('oklch(70% 0.115 197)'),
      secondary: seed('oklch(68% 0.13 268)'),
      neutral: seed('oklch(62% 0.014 235)'),
      ...STATUS_RAMPS
    }
  }
}

/**
 * High Contrast.
 *
 * The shared mapping is tuned so the app looks the way it should; this theme
 * is what happens when legibility is allowed to win every argument instead.
 * Text moves a full step further from its background at every weight, borders
 * stop being hairlines, and titles go to the darkest step the ramp has.
 *
 * That trade is the point of it being a theme rather than the default. Pushed
 * into the defaults it made light mode heavy and muddy for contrast nobody had
 * asked for — the four weights above `dimmed` already passed with room. Offered
 * as a choice, the same ladder is exactly what someone on a bright screen or a
 * cheap panel wants, and it is the standard shape of a high-contrast mode:
 * arbitrarily widen the gap between every shape and its background.
 *
 * It also keeps the checker honest. This is the one theme measured against the
 * strict pair set — including the two pairs the defaults deliberately do not
 * meet — so `CONTRAST_PAIRS` being lenient can never quietly become
 * `CONTRAST_PAIRS` being wrong.
 */
const HIGH_CONTRAST: BuiltInTheme = {
  id: 'high-contrast',
  label: 'High Contrast',
  description: 'Neutral blue-gray with every weight pushed apart. For bright rooms.',
  light: {
    ramps: {
      primary: palette('blue'),
      secondary: palette('indigo'),
      neutral: palette('slate'),
      ...STATUS_RAMPS
    },
    values: {
      /*
       * The whole ladder one step darker, ending at 950 rather than 900 — the
       * shared mapping occupies 400 through 900, so the extra step at the
       * bottom is what stops two weights colliding once everything shifts.
       */
      /* 500 alone is 4.35:1 on a raised panel, under AA. */
      'text.dimmed': between('neutral', '500', '600', 0.5),
      'text.muted': step('neutral', '600'),
      'text.toned': step('neutral', '700'),
      'text.base': step('neutral', '800'),
      'text.highlighted': step('neutral', '950'),
      /* 4.95:1 rather than 1.49:1 — the scrollbar thumb becomes a thing you see. */
      'border.base': step('neutral', '300'),
      'border.accented': step('neutral', '500')
    }
  },
  dark: {
    ramps: {
      primary: palette('sky'),
      secondary: palette('indigo'),
      neutral: palette('slate'),
      ...STATUS_RAMPS
    },
    values: {
      /* Mirrored: on a dark surface, further apart means lighter. */
      'text.dimmed': step('neutral', '400'),
      'text.muted': step('neutral', '300'),
      'text.toned': step('neutral', '200'),
      'text.base': step('neutral', '100'),
      'border.base': step('neutral', '600'),
      'border.accented': step('neutral', '500')
    }
  }
}

/*
 * The colour-variety set. Each takes a hue the themes above leave empty and pairs
 * it with one of Tailwind's tinted greys, so the neutral carries the mood as
 * much as the accent does.
 */
const ROSE = sameInBothModes(
  {
    id: 'rose',
    label: 'Rosé',
    description: 'Rose and purple on a dusky mauve gray.'
  },
  { primary: palette('rose'), secondary: palette('purple'), neutral: palette('mauve') }
)

/*
 * Tailwind's own `olive` is too pale through the middle — its 500 is 4.26:1 on
 * white, under what `text.muted` needs — so the grey is seeded at olive's hue
 * and walks the darker neutral ladder instead.
 */
const GROVE = sameInBothModes(
  {
    id: 'grove',
    label: 'Grove',
    description: 'Emerald and lime on a mossy olive gray.'
  },
  {
    primary: palette('emerald'),
    secondary: palette('lime'),
    neutral: seed('oklch(58% 0.016 128)')
  }
)

const AMETHYST = sameInBothModes(
  {
    id: 'amethyst',
    label: 'Amethyst',
    description: 'Violet and cyan on a cool zinc gray.'
  },
  { primary: palette('violet'), secondary: palette('cyan'), neutral: palette('zinc') }
)

/*
 * Vermilion sits at hue 32, between Tailwind's `red` and `orange`, so like
 * Nocturne it is seeded rather than named — and it is far enough from Kleron's
 * amber that the two never read as the same theme.
 */
const EMBER = sameInBothModes(
  {
    id: 'ember',
    label: 'Ember',
    description: 'Vermilion and teal on a warm taupe gray.'
  },
  {
    primary: seed('oklch(64% 0.19 32)'),
    secondary: palette('teal'),
    neutral: palette('taupe')
  }
)

export const BUILT_IN_THEMES: readonly BuiltInTheme[] = [
  KLERON,
  NOCTURNE,
  ROSE,
  GROVE,
  AMETHYST,
  EMBER,
  HIGH_CONTRAST
]

/** The theme measured against the strict pair set. */
export const HIGH_CONTRAST_THEME_ID = HIGH_CONTRAST.id

export const DEFAULT_THEME_ID = KLERON.id

export function findTheme(id: string): BuiltInTheme | undefined {
  return BUILT_IN_THEMES.find((theme) => theme.id === id)
}
