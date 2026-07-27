/**
 * Curated syntax palettes — the single source of truth for token colour.
 *
 * The design system, in one paragraph
 * ----------------------------------
 * Hue encodes a token's **role family**, not its token type; *value* separates
 * members within a family. There are four families plus an alert channel:
 *
 *   - **inert** — comments, punctuation, brackets. Lowest chroma, lowest
 *     contrast. Present when you look for it, invisible when you don't.
 *   - **structure** — keywords, operators, control flow. The grammar of the
 *     language. Carries each palette's anchor hue.
 *   - **naming** — functions, types, properties. What the author named.
 *   - **literal** — strings, numbers, booleans, regex. Data baked into source.
 *   - **alert** — invalid and deleted. Red in every palette on purpose: "this
 *     is broken" must never depend on which palette you picked.
 *
 * Why this and not a colour per token type: Kleron's editor is disproportionately
 * a *reading* surface — you review agent-written code far more than you type
 * greenfield. Families that read as families let you scan structure without
 * decoding a dozen arbitrary hues.
 *
 * The one deliberate inversion: **strings are the quietest literal, not the
 * loudest.** Most themes make strings a bright green or orange even though they
 * are often the largest blocks of text on screen. The brightest token here is
 * the function call, because "what does this call" is what the eye hunts for in
 * a diff.
 *
 * Variants
 * --------
 * Roles are authored as Tailwind `{color, shade}` references rather than raw
 * hex, matching how `buildMatchUIColors` and `buildXtermTheme` already work
 * (direct palette lookup, no runtime oklch resolution). A variant is then a
 * *shade shift*, which rides Tailwind's perceptually-tuned ramps instead of
 * hand-authoring 4 palettes × 4 variants × 20 roles by eye:
 *
 *   - `dark`   — the authored base.
 *   - `dim`    — background drops to neutral-950; inert roles lift one step so
 *                comments do not sink into it.
 *   - `oled`   — background is pure black; inert lifts two steps and the
 *                brightest roles pull back one to cut halation.
 *   - `light`  — the ramp mirrors (300 ↔ 700), because a shade that reads as
 *                "bright" on black reads as "washed out" on white.
 */

import type { Shade } from '@renderer/utils/cssColor'
import { twHex } from '@renderer/utils/cssColor'

export type ThemeVariant = 'light' | 'dark' | 'dim' | 'oled'

/** A Tailwind palette reference, resolved to hex at build time. */
export interface Swatch {
  color: string
  shade: Shade
}

export const SYNTAX_ROLES = [
  'comment',
  'punctuation',
  'bracket',
  'keyword',
  'operator',
  'function',
  'variable',
  'property',
  'type',
  'constant',
  'number',
  'string',
  'escape',
  'regexp',
  'tag',
  'attribute',
  'heading',
  'link',
  'quote',
  'invalid',
  'inserted',
  'deleted'
] as const

export type SyntaxRole = (typeof SYNTAX_ROLES)[number]

export interface PaletteDefinition {
  id: string
  label: string
  /** One line, shown in Settings. Says what it is for, not how it looks. */
  description: string
  /** Hue per role family. */
  families: {
    inert: string
    structure: string
    naming: string
    literal: string
    alert: string
  }
  /** Optional per-role overrides when a palette needs to break its own band. */
  overrides?: Partial<Record<SyntaxRole, Swatch>>
}

/**
 * Shade assignment per role, in family terms. Every palette shares this
 * skeleton — swapping the family hues is what makes a palette. Members are
 * ordered by emphasis within their band, which is where the "quiet strings,
 * loud calls" decision actually lives.
 */
const ROLE_SHADES: Record<
  SyntaxRole,
  { family: keyof PaletteDefinition['families']; shade: Shade }
> = {
  // Inert — recedes.
  comment: { family: 'inert', shade: 500 },
  punctuation: { family: 'inert', shade: 400 },
  bracket: { family: 'inert', shade: 400 },

  // Structure — present, never shouting.
  keyword: { family: 'structure', shade: 400 },
  operator: { family: 'structure', shade: 600 },

  // Naming — the function call is the brightest token in the editor.
  function: { family: 'naming', shade: 300 },
  type: { family: 'naming', shade: 400 },
  property: { family: 'naming', shade: 200 },
  // Variables stay near foreground: they are the most common identifier, and
  // colouring them adds noise without adding information.
  variable: { family: 'inert', shade: 200 },

  // Literal — numbers louder than strings, on purpose.
  constant: { family: 'literal', shade: 300 },
  number: { family: 'literal', shade: 300 },
  string: { family: 'literal', shade: 500 },
  escape: { family: 'literal', shade: 300 },
  regexp: { family: 'literal', shade: 400 },

  // Markup.
  tag: { family: 'structure', shade: 400 },
  attribute: { family: 'naming', shade: 300 },
  heading: { family: 'naming', shade: 300 },
  link: { family: 'literal', shade: 400 },
  quote: { family: 'inert', shade: 400 },

  // Alert channel.
  invalid: { family: 'alert', shade: 400 },
  inserted: { family: 'literal', shade: 400 },
  deleted: { family: 'alert', shade: 400 }
}

export const PALETTES: PaletteDefinition[] = [
  {
    id: 'ember',
    label: 'Ember',
    description: 'Warm anchor, cool naming. Tuned to Kleron’s default stone and amber chrome.',
    families: {
      inert: 'stone',
      structure: 'amber',
      naming: 'sky',
      literal: 'emerald',
      alert: 'red'
    }
  },
  {
    id: 'kiln',
    label: 'Kiln',
    description: 'No cool hues at all — structure separates by brightness rather than colour.',
    families: {
      inert: 'stone',
      structure: 'rose',
      naming: 'amber',
      literal: 'yellow',
      alert: 'red'
    },
    overrides: {
      // Yellow at 500 goes muddy against a warm background; the literal band
      // needs one extra step of lift here to stay separable from naming.
      string: { color: 'yellow', shade: 600 }
    }
  },
  {
    id: 'frost',
    label: 'Frost',
    description: 'Cool throughout, with the value range spread wide so tokens stay separable.',
    families: {
      inert: 'slate',
      structure: 'indigo',
      naming: 'cyan',
      literal: 'teal',
      alert: 'rose'
    }
  },
  {
    id: 'signal',
    label: 'Signal',
    description: 'Near-monochrome with one hue reserved for names. Relies least on colour vision.',
    families: {
      inert: 'zinc',
      structure: 'zinc',
      naming: 'amber',
      literal: 'zinc',
      alert: 'red'
    },
    overrides: {
      // The whole point of Signal is that structure and literals separate by
      // value alone, so they are pushed to opposite ends of the neutral ramp.
      keyword: { color: 'zinc', shade: 100 },
      operator: { color: 'zinc', shade: 400 },
      string: { color: 'zinc', shade: 400 },
      number: { color: 'zinc', shade: 300 },
      constant: { color: 'zinc', shade: 300 },
      tag: { color: 'zinc', shade: 100 }
    }
  }
]

export const DEFAULT_PALETTE_ID = 'ember'

export function getPalette(id: string): PaletteDefinition {
  return PALETTES.find((palette) => palette.id === id) ?? PALETTES[0]
}

// ── Variant shade shifting ─────────────────────────────────────────────────

const SHADES: Shade[] = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]

/** Move `steps` along the Tailwind ramp; negative is lighter. Clamps at the ends. */
function shiftShade(shade: Shade, steps: number): Shade {
  const index = SHADES.indexOf(shade)
  if (index === -1) return shade
  return SHADES[Math.min(SHADES.length - 1, Math.max(0, index + steps))]
}

/** Mirror the ramp for light backgrounds: 300 ↔ 700, 400 ↔ 600, 500 stays. */
function mirrorShade(shade: Shade): Shade {
  const index = SHADES.indexOf(shade)
  if (index === -1) return shade
  return SHADES[SHADES.length - 1 - index]
}

function shadeForVariant(shade: Shade, family: string, variant: ThemeVariant): Shade {
  const inert = family === 'inert'

  switch (variant) {
    case 'dark':
      return shade
    case 'dim':
      // Background drops one step; lift what would otherwise sink into it.
      return inert ? shiftShade(shade, -1) : shade
    case 'oled':
      // Pure black: inert needs real lift, and the brightest roles bloom.
      if (inert) return shiftShade(shade, -2)
      return shade <= 300 ? shiftShade(shade, 1) : shade
    case 'light': {
      const mirrored = mirrorShade(shade)
      // Inert must still recede on white, but mirroring alone makes it too
      // faint — pull it one step darker than the pure mirror.
      return inert ? shiftShade(mirrored, 1) : mirrored
    }
  }
}

/**
 * Resolve every role to a Tailwind swatch for a palette + variant.
 *
 * Kept separate from `resolveRoleColors` because this half is pure: `twHex`
 * needs a canvas, so the design system's own rules (which family a role belongs
 * to, how a variant shifts it) are only testable on this side of the boundary.
 */
export function resolveRoleSwatches(
  paletteId: string,
  variant: ThemeVariant
): Record<SyntaxRole, Swatch> {
  const palette = getPalette(paletteId)
  const swatches = {} as Record<SyntaxRole, Swatch>

  for (const role of SYNTAX_ROLES) {
    const override = palette.overrides?.[role]
    const spec = ROLE_SHADES[role]
    // Variant shifting always keys off the role's *semantic* family, never the
    // hue an override happens to borrow — Signal's keyword is zinc, but it is
    // still structure and must not be lifted like a comment.
    swatches[role] = {
      color: override?.color ?? palette.families[spec.family],
      shade: shadeForVariant(override?.shade ?? spec.shade, spec.family, variant)
    }
  }

  return swatches
}

/** The family each role belongs to. Exposed for tests and for later cards. */
export function familyForRole(role: SyntaxRole): keyof PaletteDefinition['families'] {
  return ROLE_SHADES[role].family
}

/** Resolve every role to a hex colour for a palette + variant. */
export function resolveRoleColors(
  paletteId: string,
  variant: ThemeVariant
): Record<SyntaxRole, string> {
  const swatches = resolveRoleSwatches(paletteId, variant)
  const colors = {} as Record<SyntaxRole, string>

  for (const role of SYNTAX_ROLES) {
    colors[role] = twHex(swatches[role].color, swatches[role].shade)
  }

  return colors
}

/** Options for the Settings select. */
export const PALETTE_ITEMS = PALETTES.map((palette) => ({
  label: palette.label,
  value: palette.id,
  description: palette.description
}))
