import { describe, expect, it } from 'vitest'
import { DEFAULT_THEME_ID, selectTheme } from '../index'
import { parseColor } from '../color'
import { AA_LARGE, AA_NORMAL, contrastRatio } from '../contrast'
import {
  NOCTALIA_ROLES,
  noctaliaTemplate,
  parseNoctaliaPalette,
  withNoctaliaColors
} from '../noctalia'

function exportedPalette(): unknown {
  return JSON.parse(
    noctaliaTemplate().replace(/\{\{colors\.\w+\.(light|dark)\.hex\}\}/g, (_, mode) =>
      mode === 'light' ? '#eeeeee' : '#222222'
    )
  )
}

describe('Noctalia palette boundary', () => {
  it('exports and validates both explicit variants without relying on desktop mode propagation', () => {
    const palette = parseNoctaliaPalette(exportedPalette())
    expect(Object.keys(palette.light)).toHaveLength(NOCTALIA_ROLES.length)
    expect(palette.dark.primary).toBe('#222222')
    expect(palette.light.primary).toBe('#eeeeee')
  })

  it.each([null, {}, { version: 2 }, { version: 1, dark: {} }])(
    'rejects incomplete/unknown formats: %j',
    (value) => {
      expect(() => parseNoctaliaPalette(value)).toThrow()
    }
  )

  it('rejects CSS injection and incomplete writes without accepting a partial palette', () => {
    const palette = parseNoctaliaPalette(exportedPalette())
    palette.light.surface = '#ffffff; color: red'
    expect(() => parseNoctaliaPalette(palette)).toThrow('light.surface')
  })

  it('uses imported colors in the existing resolver while preserving saved overrides', () => {
    const palette = parseNoctaliaPalette(exportedPalette())
    palette.dark.primary = '#aabbcc'
    palette.dark.surface = '#112233'
    palette.dark.on_surface = '#ffffff'
    const saved = Object.freeze({ 'surface.base': '#000000', 'shape.radius': '9px' })
    const theme = selectTheme({
      themeId: DEFAULT_THEME_ID,
      mode: 'dark',
      overrides: withNoctaliaColors(saved, palette, 'dark')
    })
    expect(theme.resolved.tokens.get('surface.base')).toBe('#112233')
    expect(theme.resolved.tokens.get('accent.primary')).toBe('#aabbcc')
    expect(theme.resolved.tokens.get('text.base')).toBe('#ffffff')
    expect(theme.resolved.tokens.get('shape.radius')).toBe('9px')
    expect(theme.resolved.unresolved).toEqual([])
    expect(withNoctaliaColors(saved, null, 'dark')).toBe(saved)
    expect(saved['surface.base']).toBe('#000000')
  })

  it('derives the canvas as a hex a step below the surface, keeping its hue', () => {
    const palette = parseNoctaliaPalette(exportedPalette())
    palette.dark.surface = '#1e2a3a'
    palette.light.surface = '#f4f7fb'
    for (const mode of ['dark', 'light'] as const) {
      const canvas = withNoctaliaColors({}, palette, mode)['surface.canvas'] as string
      expect(canvas).toMatch(/^#[\da-f]{6}$/)
      const surface = parseColor(palette[mode].surface)!
      const lowered = parseColor(canvas)!
      expect(lowered.l, mode).toBeLessThan(surface.l)
      expect(Math.abs(lowered.h - surface.h), mode).toBeLessThan(5)
    }
  })

  it.each([
    // Material-ish dark and light schemes: on_surface_variant close to on_surface.
    ['dark', '#141218', '#1d1b20', '#e6e0e9', '#cac4d0'],
    ['light', '#fef7ff', '#f7f2fa', '#1d1b20', '#49454f']
  ] as const)(
    'steps muted and dimmed below toned in %s mode, keeping them legible',
    (mode, surface, low, onSurface, variant) => {
      const palette = parseNoctaliaPalette(exportedPalette())
      Object.assign(palette[mode], {
        surface,
        surface_container_low: low,
        on_surface: onSurface,
        on_surface_variant: variant
      })
      const o = withNoctaliaColors({}, palette, mode)
      const l = (key: string): number => parseColor(o[key] as string)!.l
      const bg = parseColor(surface)!
      expect(o['text.toned']).toBe(variant)
      // Each tier sits strictly between the one above it and the surface.
      const order = ['text.toned', 'text.muted', 'text.dimmed'].map(l)
      const sign = mode === 'dark' ? -1 : 1
      expect(sign * (order[1] - order[0])).toBeGreaterThan(0.03)
      expect(sign * (order[2] - order[1])).toBeGreaterThan(0.03)
      expect(contrastRatio(parseColor(o['text.muted'] as string)!, bg)).toBeGreaterThanOrEqual(
        AA_NORMAL
      )
      expect(contrastRatio(parseColor(o['text.dimmed'] as string)!, bg)).toBeGreaterThanOrEqual(
        AA_LARGE
      )
    }
  )
})
