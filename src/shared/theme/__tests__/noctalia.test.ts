import { describe, expect, it } from 'vitest'
import { DEFAULT_THEME_ID, selectTheme } from '../index'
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
})
