import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PALETTE_ID,
  PALETTES,
  SYNTAX_ROLES,
  familyForRole,
  getPalette,
  resolveRoleSwatches,
  type SyntaxRole,
  type ThemeVariant
} from './roles'
import { ROLE_SCOPES_FOR_TEST } from './shikiTheme'

const VARIANTS: ThemeVariant[] = ['light', 'dark', 'dim', 'oled']
const INERT_ROLES = SYNTAX_ROLES.filter((role) => familyForRole(role) === 'inert')

describe('palette definitions', () => {
  it('has a stable default', () => {
    expect(getPalette(DEFAULT_PALETTE_ID).id).toBe(DEFAULT_PALETTE_ID)
  })

  it('falls back to the first palette for an unknown id', () => {
    expect(getPalette('not-a-palette')).toBe(PALETTES[0])
  })

  it('gives every palette a unique id and a description', () => {
    const ids = PALETTES.map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const palette of PALETTES) {
      expect(palette.description.length).toBeGreaterThan(0)
      expect(palette.label.length).toBeGreaterThan(0)
    }
  })

  it('resolves every role in every palette and variant', () => {
    for (const palette of PALETTES) {
      for (const variant of VARIANTS) {
        const swatches = resolveRoleSwatches(palette.id, variant)
        for (const role of SYNTAX_ROLES) {
          expect(swatches[role]?.color, `${palette.id}/${variant}/${role}`).toBeTruthy()
          expect(swatches[role]?.shade, `${palette.id}/${variant}/${role}`).toBeGreaterThan(0)
        }
      }
    }
  })
})

describe('design invariants', () => {
  /**
   * The signature decision: strings are the *quietest* literal, not the
   * loudest. Higher Tailwind shade = darker = quieter on a dark background.
   */
  it('keeps strings quieter than numbers in every palette', () => {
    for (const palette of PALETTES) {
      const { string, number } = resolveRoleSwatches(palette.id, 'dark')
      expect(string.shade, palette.id).toBeGreaterThan(number.shade)
    }
  })

  it('makes the function call the brightest naming token', () => {
    for (const palette of PALETTES) {
      const swatches = resolveRoleSwatches(palette.id, 'dark')
      expect(swatches.function.shade, palette.id).toBeLessThanOrEqual(swatches.type.shade)
    }
  })

  it('keeps the alert channel on a red hue regardless of palette', () => {
    for (const palette of PALETTES) {
      const { invalid, deleted } = resolveRoleSwatches(palette.id, 'dark')
      expect(['red', 'rose'], palette.id).toContain(invalid.color)
      expect(['red', 'rose'], palette.id).toContain(deleted.color)
    }
  })

  it('keeps Signal near-monochrome, with one hue reserved for naming', () => {
    const swatches = resolveRoleSwatches('signal', 'dark')
    const hues = new Set(SYNTAX_ROLES.map((role) => swatches[role].color))
    // zinc + amber + the alert red.
    expect(hues.size).toBeLessThanOrEqual(3)
    expect(swatches.function.color).toBe('amber')
    expect(swatches.keyword.color).toBe('zinc')
  })

  it('keeps Kiln free of cool hues', () => {
    const swatches = resolveRoleSwatches('kiln', 'dark')
    const cool = ['sky', 'blue', 'indigo', 'cyan', 'teal', 'emerald', 'green', 'violet', 'slate']
    for (const role of SYNTAX_ROLES) {
      expect(cool, `kiln/${role}`).not.toContain(swatches[role].color)
    }
  })
})

describe('variant shifting', () => {
  it('leaves dark as the authored base, overrides included', () => {
    // Ember takes the family default...
    expect(resolveRoleSwatches('ember', 'dark').keyword).toEqual({ color: 'amber', shade: 400 })
    // ...and Signal's override passes through untouched.
    expect(resolveRoleSwatches('signal', 'dark').keyword).toEqual({ color: 'zinc', shade: 100 })
    expect(resolveRoleSwatches('kiln', 'dark').string).toEqual({ color: 'yellow', shade: 600 })
  })

  it('lifts inert roles one step on dim so comments do not sink', () => {
    for (const palette of PALETTES) {
      const dark = resolveRoleSwatches(palette.id, 'dark')
      const dim = resolveRoleSwatches(palette.id, 'dim')
      for (const role of INERT_ROLES) {
        expect(dim[role].shade, `${palette.id}/${role}`).toBeLessThan(dark[role].shade)
      }
    }
  })

  it('lifts inert roles further on oled than on dim', () => {
    for (const palette of PALETTES) {
      const dim = resolveRoleSwatches(palette.id, 'dim')
      const oled = resolveRoleSwatches(palette.id, 'oled')
      expect(oled.comment.shade, palette.id).toBeLessThan(dim.comment.shade)
    }
  })

  it('pulls the brightest roles back on oled to cut halation', () => {
    const dark = resolveRoleSwatches('ember', 'dark')
    const oled = resolveRoleSwatches('ember', 'oled')
    // function is authored at 300 — bright enough to bloom on pure black.
    expect(dark.function.shade).toBe(300)
    expect(oled.function.shade).toBeGreaterThan(dark.function.shade)
  })

  it('does not touch non-inert mid-range roles on dim', () => {
    const dark = resolveRoleSwatches('ember', 'dark')
    const dim = resolveRoleSwatches('ember', 'dim')
    expect(dim.keyword.shade).toBe(dark.keyword.shade)
    expect(dim.string.shade).toBe(dark.string.shade)
  })

  it('mirrors the ramp for light so bright-on-black becomes dark-on-white', () => {
    const dark = resolveRoleSwatches('ember', 'dark')
    const light = resolveRoleSwatches('ember', 'light')
    // 300 (bright on dark) mirrors to 700 (readable on white).
    expect(dark.function.shade).toBe(300)
    expect(light.function.shade).toBe(700)
    // Inert still recedes, one step darker than the pure mirror.
    expect(light.comment.shade).toBeGreaterThan(500)
  })

  it('keeps every role legible-side of the ramp on light', () => {
    for (const palette of PALETTES) {
      const light = resolveRoleSwatches(palette.id, 'light')
      for (const role of SYNTAX_ROLES) {
        // Nothing should sit at 50–200 on a near-white background.
        expect(light[role].shade, `${palette.id}/${role}`).toBeGreaterThanOrEqual(300)
      }
    }
  })
})

describe('shiki scope coverage', () => {
  it('maps every role to at least one TextMate scope', () => {
    for (const role of SYNTAX_ROLES) {
      expect(ROLE_SCOPES_FOR_TEST[role as SyntaxRole]?.length, role).toBeGreaterThan(0)
    }
  })

  it('does not assign one scope to two roles', () => {
    const seen = new Map<string, SyntaxRole>()
    for (const role of SYNTAX_ROLES) {
      for (const scope of ROLE_SCOPES_FOR_TEST[role]) {
        expect(seen.has(scope), `${scope} claimed by ${seen.get(scope)} and ${role}`).toBe(false)
        seen.set(scope, role)
      }
    }
  })
})
