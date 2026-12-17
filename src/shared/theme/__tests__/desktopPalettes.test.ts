import { describe, expect, it } from 'vitest'
import { parseKdeGlobals, parseOmarchyColors } from '../desktopPalettes'
import { NOCTALIA_ROLES, withNoctaliaColors } from '../noctalia'

const BREEZE_DARK = `
[ColorEffects:Disabled]
Color=56,56,56

[Colors:Selection]
BackgroundNormal=61,174,233
ForegroundNormal=252,252,252

[Colors:View]
BackgroundNormal=20,22,24
DecorationHover=61,174,233
ForegroundNegative=218,68,83

[Colors:Window]
BackgroundNormal=32,35,38
ForegroundInactive=161,169,177
ForegroundNormal=252,252,252

[Colors:Window][Inactive]
BackgroundNormal=0,0,0

[General]
ColorScheme=BreezeDark
`

describe('parseKdeGlobals', () => {
  it('maps the active scheme into the mode its background belongs to', () => {
    const palette = parseKdeGlobals(BREEZE_DARK)
    expect(palette.light).toBeNull()
    expect(palette.dark?.surface).toBe('#202326')
    expect(palette.dark?.on_surface).toBe('#fcfcfc')
    expect(palette.dark?.primary).toBe('#3daee9')
    expect(palette.dark?.error).toBe('#da4453')
    expect(Object.keys(palette.dark!)).toHaveLength(NOCTALIA_ROLES.length)
  })

  it("prefers Plasma's accent color over the selection color", () => {
    const palette = parseKdeGlobals(`${BREEZE_DARK}AccentColor=233,100,61\n`)
    expect(palette.dark?.primary).toBe('#e9643d')
  })

  it('places a light scheme in light mode only', () => {
    const light = BREEZE_DARK.replace('BackgroundNormal=32,35,38', 'BackgroundNormal=239,240,241')
    const palette = parseKdeGlobals(light)
    expect(palette.dark).toBeNull()
    expect(palette.light?.surface).toBe('#eff0f1')
  })

  it('rejects an incomplete scheme', () => {
    expect(() => parseKdeGlobals('[General]\nColorScheme=Foo\n')).toThrow('color scheme')
  })
})

describe('parseOmarchyColors', () => {
  const tokyoNight = {
    background: '#1a1b26',
    foreground: '#a9b1d6',
    accent: '#7aa2f7',
    color1: '#f7768e',
    color5: '#bb9af7'
  }

  it('maps background, foreground, accent and ANSI red/magenta', () => {
    const palette = parseOmarchyColors(tokyoNight)
    expect(palette.light).toBeNull()
    expect(palette.dark?.primary).toBe('#7aa2f7')
    expect(palette.dark?.error).toBe('#f7768e')
    expect(palette.dark?.secondary).toBe('#bb9af7')
  })

  it('applies only in its own mode', () => {
    const palette = parseOmarchyColors(tokyoNight)
    expect(withNoctaliaColors({}, palette, 'dark')['surface.base']).toBe('#1a1b26')
    expect(withNoctaliaColors({}, palette, 'light')).toEqual({})
  })

  it('rejects a theme without the core colors', () => {
    expect(() => parseOmarchyColors({ background: '#000000' })).toThrow('Omarchy')
  })
})
