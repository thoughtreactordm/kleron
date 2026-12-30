import { describe, expect, it } from 'vitest'
import { resolveAnsiPalette } from '../ansiPalettes'

describe('resolveAnsiPalette', () => {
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
    expect(resolveAnsiPalette('nope', false)).toEqual(resolveAnsiPalette('default', false))
    expect(resolveAnsiPalette('nope', true).blue).toBe('#0451a5')
  })
})
