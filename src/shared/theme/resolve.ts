/**
 * Composing a theme, a user's overrides and the system's motion
 * preference into one flat map of token id to CSS value.
 *
 * Pure, and deliberately so: this is the function the renderer calls on every
 * keystroke in the token editor, and it is also the function the tests assert
 * "swapping a theme touches zero component code" against. Nothing here reaches
 * for the DOM.
 */

import { clampToGamut, formatOklch, oklch, parseColor } from './color'
import { resolveRamp, RAMP_STEPS, type RampSpec, type RampSteps } from './ramp'
import { normalizeLength } from './spacing'
import {
  COLOR_ROLES,
  findToken,
  rampTokenId,
  TOKENS,
  type ColorRoleId,
  type ResolvedTokens
} from './tokens'
import {
  SEMANTIC_MAPPING,
  STRUCTURAL_DEFAULTS,
  DARK_SURFACE_MAPPING,
  type BuiltInTheme,
  type DarkSurface,
  type SemanticSource,
  type ThemeMode,
  type ThemeVariant
} from './themes'

/**
 * The user's overrides. A ramp role is overridden with a spec; everything
 * else with a literal CSS value.
 */
export type ThemeOverrides = Readonly<Record<string, string | RampSpec>>

export interface ResolvedTheme {
  /** Token id to CSS value, colour roles already expanded to eleven steps. */
  readonly tokens: ResolvedTokens
  /** CSS custom property to value — what the bridge writes. */
  readonly cssVars: ReadonlyMap<string, string>
  /**
   * Overrides that named a real token but could not be resolved — an
   * unparseable colour, a palette name that is not Tailwind's, a length that is
   * not px, rem or a bare zero (see `lengthPx`). Reported so the
   * editor can mark the row rather than showing a value nobody chose.
   */
  readonly unresolved: readonly string[]
  /**
   * Overrides naming a token the catalog does not define. **Kept, not
   * dropped.** Themes gain and lose tokens, and a user who switches theme,
   * finds a token gone and switches back must find their override intact. They
   * are inert until a theme defines the name again.
   */
  readonly unknown: readonly string[]
}

export interface ResolveOptions {
  readonly theme: BuiltInTheme
  readonly mode: ThemeMode
  readonly overrides?: ThemeOverrides
  /**
   * The system's `prefers-reduced-motion`. When this is true the motion
   * tokens are clamped *after* overrides, so no theme and no override can
   * defeat it.
   */
  readonly reducedMotion?: boolean
  /**
   * How deep a dark variant's surfaces sit. Ignored in light. Layered over the
   * shared mapping and under the theme's own values, so a theme that pins a
   * surface keeps it.
   */
  readonly darkSurface?: DarkSurface
}

function isRampSpec(value: unknown): value is RampSpec {
  return typeof value === 'object' && value !== null && 'mode' in value
}

/** Resolve a `SemanticSource` against the already-expanded ramp steps. */
function readSource(source: SemanticSource, tokens: Map<string, string>): string | null {
  if (typeof source === 'string') return source
  const at = tokens.get(rampTokenId(source.role, source.step)) ?? null
  if (!source.toward || at === null) return at
  const end = tokens.get(rampTokenId(source.role, source.toward.step))
  const from = parseColor(at)
  const to = end === undefined ? null : parseColor(end)
  if (!from || !to) return at
  // A half step between two steps of one ramp, interpolated in OKLCH. An
  // achromatic end has no meaningful hue, so it borrows the other end's.
  const t = source.toward.amount
  const fromHue = from.c < 0.002 ? to.h : from.h
  const toHue = to.c < 0.002 ? fromHue : to.h
  const turn = ((toHue - fromHue + 540) % 360) - 180
  return formatOklch(
    clampToGamut(
      oklch(from.l + (to.l - from.l) * t, from.c + (to.c - from.c) * t, fromHue + turn * t)
    )
  )
}

export function resolveTheme(options: ResolveOptions): ResolvedTheme {
  const { theme, mode, overrides = {}, reducedMotion = false, darkSurface = 'default' } = options
  const variant: ThemeVariant = theme[mode]

  const tokens = new Map<string, string>()
  const unresolved: string[] = []
  const unknown: string[] = []

  /*
   * 1. Ramps first — everything else may reference a step of one. An override
   *    replaces the theme's spec outright rather than merging with it: a ramp
   *    half from the theme and half from the user is neither, and the three
   *    authoring modes are not mergeable anyway.
   */
  for (const role of COLOR_ROLES) {
    const id = `color.${role.id}`
    const override = overrides[id]
    const spec: RampSpec | undefined = isRampSpec(override)
      ? override
      : variant.ramps[role.id as ColorRoleId]

    let steps: RampSteps | null = spec ? resolveRamp(spec) : null
    if (!steps && isRampSpec(override)) {
      // The override is what failed. Fall back to the theme's own ramp so the
      // app stays usable, and say which token is showing something unchosen.
      unresolved.push(id)
      const themeSpec = variant.ramps[role.id as ColorRoleId]
      steps = themeSpec ? resolveRamp(themeSpec) : null
    }
    if (!steps) continue

    for (const step of RAMP_STEPS) {
      tokens.set(rampTokenId(role.id, step), steps[step])
    }
  }

  // 2. Structural defaults, then 3. the mode's semantic mapping and its dark
  //    surface refinement, then 4. the variant's own values on top of all three.
  for (const [id, value] of Object.entries(STRUCTURAL_DEFAULTS)) {
    tokens.set(id, value)
  }
  const surfaceMapping =
    mode === 'dark' && darkSurface !== 'default' ? DARK_SURFACE_MAPPING[darkSurface] : {}
  for (const [id, source] of Object.entries({ ...SEMANTIC_MAPPING[mode], ...surfaceMapping })) {
    const value = readSource(source, tokens)
    if (value !== null) tokens.set(id, value)
  }
  for (const [id, source] of Object.entries(variant.values ?? {})) {
    const value = readSource(source, tokens)
    if (value !== null) tokens.set(id, value)
  }

  // 5. The user, last — except for the motion clamp below.
  for (const [id, value] of Object.entries(overrides)) {
    if (isRampSpec(value)) continue // handled in step 1
    const token = findToken(id)
    if (!token) {
      unknown.push(id)
      continue
    }
    if (token.kind === 'length') {
      // Length tokens feed `calc()` ladders (radius, type scale), where one
      // invalid value invalidates every step derived from it. A value that is
      // not a length keeps the theme's own and is reported, like a bad colour.
      const length = normalizeLength(value)
      if (length === null) {
        unresolved.push(id)
        continue
      }
      tokens.set(id, length)
      continue
    }
    tokens.set(id, value)
  }

  // 5b. Tokens nobody set take their source's final value, override included.
  for (const token of TOKENS) {
    if (!token.follows || tokens.has(token.id)) continue
    const source = tokens.get(token.follows)
    if (source !== undefined) tokens.set(token.id, source)
  }

  /*
   * 6. After the user, because the point is that it cannot be overridden — an
   *    accessibility preference the OS states is not something a theme gets a
   *    vote on. Set to zero rather than merely shortened.
   */
  if (reducedMotion) {
    tokens.set('motion.duration', '0ms')
  }

  return {
    tokens,
    cssVars: toCssVars(tokens),
    unresolved,
    unknown
  }
}

/**
 * Map token ids onto the custom properties the bridge writes.
 *
 * Ramp steps take their role's variable with the step appended, which is why
 * the catalog only declares the base. A token with no descriptor is skipped —
 * that is the unknown-override case, and it has no variable to land on.
 */
function toCssVars(tokens: ReadonlyMap<string, string>): Map<string, string> {
  const vars = new Map<string, string>()

  for (const [id, value] of tokens) {
    const dashIndex = id.lastIndexOf('-')
    if (id.startsWith('color.') && dashIndex > 0) {
      const base = findToken(id.slice(0, dashIndex))
      if (base) {
        vars.set(`${base.cssVar}-${id.slice(dashIndex + 1)}`, value)
        continue
      }
    }

    const token = findToken(id)
    if (token) vars.set(token.cssVar, value)
  }

  return vars
}
