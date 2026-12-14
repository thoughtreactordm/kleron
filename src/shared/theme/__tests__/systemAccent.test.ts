import { describe, expect, it } from 'vitest'
import { parseSystemAccent, withSystemAccent } from '../systemAccent'

describe('parseSystemAccent', () => {
  it("normalises Electron's RGBA hex to #rrggbb", () => {
    expect(parseSystemAccent('0078D4FF')).toBe('#0078d4')
    expect(parseSystemAccent('#0078d4')).toBe('#0078d4')
  })

  it('treats anything else as no accent', () => {
    expect(parseSystemAccent(false)).toBeNull()
    expect(parseSystemAccent('')).toBeNull()
    expect(parseSystemAccent('blue')).toBeNull()
  })
})

describe('withSystemAccent', () => {
  it('seeds the primary ramp over a saved primary', () => {
    const saved = { 'color.primary': { mode: 'palette', palette: 'violet' } } as const
    expect(withSystemAccent(saved, '#0078d4')).toEqual({
      'color.primary': { mode: 'seed', seed: '#0078d4' }
    })
  })

  it('leaves overrides alone without an accent', () => {
    const saved = { 'surface.base': '#000000' }
    expect(withSystemAccent(saved, null)).toBe(saved)
  })
})
