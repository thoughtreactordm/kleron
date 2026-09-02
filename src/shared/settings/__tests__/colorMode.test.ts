import { describe, expect, it } from 'vitest'
import { preferenceToVueUseStore, resolveColorMode } from '../colorMode'

describe('resolveColorMode', () => {
  it('honours an explicit light or dark preference regardless of the OS', () => {
    expect(resolveColorMode('light', true)).toBe('light')
    expect(resolveColorMode('light', false)).toBe('light')
    expect(resolveColorMode('dark', true)).toBe('dark')
    expect(resolveColorMode('dark', false)).toBe('dark')
  })

  it('follows the OS only when the preference is system', () => {
    expect(resolveColorMode('system', true)).toBe('dark')
    expect(resolveColorMode('system', false)).toBe('light')
  })
})

describe('preferenceToVueUseStore', () => {
  it('maps system onto VueUse auto and leaves the rest alone', () => {
    expect(preferenceToVueUseStore('system')).toBe('auto')
    expect(preferenceToVueUseStore('light')).toBe('light')
    expect(preferenceToVueUseStore('dark')).toBe('dark')
  })
})
