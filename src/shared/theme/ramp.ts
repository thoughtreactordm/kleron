/**
 * Colour ramps and the three ways one can be authored: a seed with a derived ramp (the default), a
 * named Tailwind palette, or all eleven steps by hand. Whichever mode, the output has the same
 * shape, so nothing downstream knows which produced it.
 */

import { clampToGamut, formatOklch, oklch, parseColor } from './color'
import {
  RAMP_CHROMA_SCALE,
  RAMP_LIGHTNESS,
  RAMP_NEUTRAL_LIGHTNESS,
  TAILWIND_PALETTES
} from './palettes'

export const RAMP_STEPS = [
  '50',
  '100',
  '200',
  '300',
  '400',
  '500',
  '600',
  '700',
  '800',
  '900',
  '950'
] as const

export type RampStep = (typeof RAMP_STEPS)[number]
export type RampSteps = Readonly<Record<RampStep, string>>

/**
 * The step a seed is taken to *be*. 500 is the conventional "this is the
 * colour" step across Tailwind and every palette that copies it, so a user
 * pasting a brand colour gets that colour at 500 rather than a ramp that merely
 * passes near it.
 */
export const SEED_STEP: RampStep = '500'

export type RampSpec =
  | { readonly mode: 'palette'; readonly palette: string }
  | { readonly mode: 'seed'; readonly seed: string }
  | { readonly mode: 'custom'; readonly steps: RampSteps }

/**
 * The chroma below which a seed counts as a grey and walks the neutral ladder. It matches the
 * threshold the generator uses to split Tailwind's families, and a tinted grey is still a grey.
 */
const NEUTRAL_CHROMA_MAX = 0.05

/**
 * Holds hue and walks an averaged Tailwind ladder for lightness; steps outside sRGB give up
 * chroma, not lightness. The seed's lightness is discarded so a pale seed still gets a dark end.
 * On the chromatic ladder a grey would give body text that cannot reach 4.5:1.
 */
export function rampFromSeed(seed: string): RampSteps | null {
  const parsed = parseColor(seed)
  if (!parsed) return null

  const ladder = parsed.c <= NEUTRAL_CHROMA_MAX ? RAMP_NEUTRAL_LIGHTNESS : RAMP_LIGHTNESS

  const steps: Partial<Record<RampStep, string>> = {}
  for (const step of RAMP_STEPS) {
    const derived = oklch(ladder[step], parsed.c * RAMP_CHROMA_SCALE[step], parsed.h, parsed.alpha)
    steps[step] = formatOklch(clampToGamut(derived))
  }
  return steps as RampSteps
}

/** True when `name` is a Tailwind ramp the user may select. */
export function isTailwindPalette(name: string): boolean {
  return Object.hasOwn(TAILWIND_PALETTES, name)
}

/**
 * Resolves a spec to eleven values, or null for an unparseable seed or a palette name that is not
 * Tailwind's. Null is deliberate: a silent fallback would show a colour nobody chose with nothing
 * explaining why, so the caller reports it.
 */
export function resolveRamp(spec: RampSpec): RampSteps | null {
  switch (spec.mode) {
    case 'palette':
      return TAILWIND_PALETTES[spec.palette] ?? null
    case 'seed':
      return rampFromSeed(spec.seed)
    case 'custom':
      return RAMP_STEPS.every((step) => parseColor(spec.steps[step]) !== null) ? spec.steps : null
  }
}

/**
 * Reads a spec back from a resolved ramp so the editor reopens on the last mode used. An exact
 * Tailwind match reports `palette`, and a ramp its own 500 would derive reports `seed`; both
 * compare canonical `oklch()` strings from `formatOklch`, so two spellings of one colour still
 * match.
 */
export function describeRamp(steps: RampSteps): RampSpec {
  for (const [name, palette] of Object.entries(TAILWIND_PALETTES)) {
    if (RAMP_STEPS.every((step) => palette[step] === steps[step])) {
      return { mode: 'palette', palette: name }
    }
  }

  const seed = steps[SEED_STEP]
  const derived = rampFromSeed(seed)
  if (derived && RAMP_STEPS.every((step) => derived[step] === steps[step])) {
    return { mode: 'seed', seed }
  }

  return { mode: 'custom', steps }
}
