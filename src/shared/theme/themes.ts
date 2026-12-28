/**
 * Built-in themes and the shared mapping that derives surfaces, text weights and borders from each
 * theme's ramps. `theme.name` picks the theme and `theme.mode` its light or dark variant, so
 * following the system keeps the choice. Themes override tokens via `values`.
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
 * Mirrors what Nuxt UI generates, so moving onto the token layer is a no-op rather than a
 * redesign, except the accents below.
 */
const LIGHT_MAPPING: Readonly<Record<string, SemanticSource>> = {
  /*
   * Stays within one ramp step of the tab strip's former `color-mix(base p%, black)`. Light's 97%
   * mix landed on 100 almost exactly.
   */
  'surface.canvas': step('neutral', '100'),
  'surface.base': WHITE,
  'surface.muted': step('neutral', '50'),
  'surface.elevated': step('neutral', '100'),
  'surface.accented': step('neutral', '200'),
  'surface.inverted': step('neutral', '900'),

  /*
   * `dimmed` and `muted` must clear WCAG AA (4.5:1) on the window and a raised panel; placeholder
   * text uses `dimmed` and is not exempt. Whole steps would invert the ladder or darken every
   * weight, so they sit 20% and 50% of the way to 600. `scripts/audit-colours.mjs` enforces this
   * in lint.
   */
  'text.dimmed': between('neutral', '500', '600', 0.2),
  'text.muted': between('neutral', '500', '600', 0.5),
  'text.toned': step('neutral', '600'),
  'text.base': step('neutral', '700'),
  'text.highlighted': step('neutral', '900'),
  'text.inverted': WHITE,

  /*
   * `accented` is 1.49:1 on white, below the 3:1 WCAG 1.4.11 asks of a control boundary. That
   * clause applies where the boundary alone identifies the control; here inputs are also
   * identified by their fill, so the hairline ships on purpose.
   */
  'border.muted': step('neutral', '200'),
  'border.base': step('neutral', '200'),
  'border.accented': step('neutral', '300'),
  'border.inverted': step('neutral', '900'),

  /*
   * 700, not Nuxt UI's 500: amber at 500 is about 2:1 on white, and at 600 it reaches 3.19 on the
   * window but only 2.84 on a raised panel. 700 clears 4.4 on both surfaces for every role, so it
   * is also safe as text.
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
   * Halfway between 950 and 900. Full 950 drops about 7% OKLCH lightness below 900 and reads too
   * stark against the panels; halfway keeps the drop nearer light mode's ~3% step while preserving
   * the neutral hue.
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

  /* Accents use 400 on a dark surface for the same contrast reason as 700 in light mode. */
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
 * How deep a dark variant's surfaces sit; `default` is the mapping above. These refine dark rather
 * than being themes, and sit under the theme's own `values` and overrides, so a pinned surface
 * keeps its colour. Light ignores the setting.
 */
export type DarkSurface = 'default' | 'dim' | 'oled'

export const DARK_SURFACES: readonly DarkSurface[] = ['default', 'dim', 'oled']

export const DARK_SURFACE_MAPPING: Readonly<
  Record<Exclude<DarkSurface, 'default'>, Readonly<Record<string, SemanticSource>>>
> = {
  dim: {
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
   * The window is true black; raised surfaces and borders keep their dark steps so popovers still
   * read as in front. Canvas stays black too, since a lifted one turns the flush tab strip into a
   * grey band over black panels; spaced mode relies on `border.base` to separate cards.
   */
  oled: {
    'surface.canvas': BLACK,
    'surface.base': BLACK,
    'border.muted': step('neutral', '800'),
    'border.base': step('neutral', '800')
  }
}

/**
 * Shape, type and motion defaults shared by every built-in, since geometry is an override rather
 * than a reason to fork a palette; a theme that needs different geometry declares it in `values`.
 * `shape.radius` is 0.25rem to match Nuxt UI's `--ui-radius`.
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
   * Applied over the derived mapping and structural defaults, with the same union as the mapping,
   * so a theme can pin a token to a literal or move it to another step of its own ramp. Literals
   * only would hardcode colours that stop matching once the ramp changes.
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
 * Status ramps are shared by every theme: an error being red is not a stylistic choice, and
 * recolouring it would trade legibility for coherence.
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
 * Off-palette: primary at hue 197 sits between Tailwind's `teal` (183) and `cyan` (221), and the
 * neutral is a faintly cool grey, so neither ramp can be named from Tailwind. It shows the token
 * layer replaces Nuxt UI's generated colours rather than aliasing them.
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
 * Legibility pushed further: text one full step further from its background at every weight,
 * borders stop being hairlines, titles at the darkest step. It is the one theme checked against
 * the strict contrast pairs, so the lenient defaults cannot quietly go wrong.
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
 * Each takes a hue the themes above leave empty and pairs it with a Tailwind tinted grey, so the
 * neutral carries the mood as much as the accent.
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

export const HIGH_CONTRAST_THEME_ID = HIGH_CONTRAST.id

export const DEFAULT_THEME_ID = KLERON.id

export function findTheme(id: string): BuiltInTheme | undefined {
  return BUILT_IN_THEMES.find((theme) => theme.id === id)
}
