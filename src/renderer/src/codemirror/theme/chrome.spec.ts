import { describe, expect, it } from 'vitest'
import { DEFAULT_THEME_ID, selectTheme, themeHex } from '@shared/theme'
import { resolveVariant } from './selection'

describe('resolveVariant', () => {
  it('reads the dark-surface choice in dark mode', () => {
    expect(resolveVariant('dark', 'default')).toBe('dark')
    expect(resolveVariant('dark', 'dim')).toBe('dim')
    expect(resolveVariant('dark', 'oled')).toBe('oled')
  })

  it('lets light outrank every surface, because they are refinements of dark', () => {
    // A light editor with an OLED-black background would be unreadable, so
    // this precedence is a correctness constraint rather than a preference.
    expect(resolveVariant('light', 'default')).toBe('light')
    expect(resolveVariant('light', 'dim')).toBe('light')
    expect(resolveVariant('light', 'oled')).toBe('light')
  })
})

describe('editor background', () => {
  it('is the resolved window surface, so dim and OLED reach the editor', () => {
    // The editor, the terminal and the titlebar all read `surface.base`, which
    // is what keeps them one surface — checked here at the token end.
    const oled = selectTheme({ themeId: DEFAULT_THEME_ID, mode: 'dark', darkSurface: 'oled' })
    expect(themeHex(oled.resolved.tokens).token('surface.base')).toBe('#000000')
  })
})
