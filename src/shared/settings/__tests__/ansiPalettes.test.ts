import { describe, expect, it } from 'vitest'
import { ANSI_PALETTES, resolveAnsiPalette } from '../ansiPalettes'

describe('resolveAnsiPalette', () => {
  it('returns the historical dark table for the default id', () => {
    expect(resolveAnsiPalette('default')).toEqual(ANSI_PALETTES['default'])
    expect(resolveAnsiPalette('default', false)).toEqual(ANSI_PALETTES['default'])
  })

  it('does not invert dark values for light — yellow is darker, not brighter', () => {
    const dark = resolveAnsiPalette('default', false)
    const light = resolveAnsiPalette('default', true)
    expect(light.yellow).not.toBe(dark.yellow)
    expect(light.white).not.toBe('#ffffff')
    expect(light.brightWhite).not.toBe('#ffffff')
  })

  it('keeps Solarized 16-color identity across modes', () => {
    expect(resolveAnsiPalette('solarized', true)).toEqual(resolveAnsiPalette('solarized', false))
  })

  it('falls back to default for an unknown id', () => {
    expect(resolveAnsiPalette('nope', false)).toEqual(ANSI_PALETTES['default'])
    expect(resolveAnsiPalette('nope', true).blue).toBe('#0451a5')
  })
})
