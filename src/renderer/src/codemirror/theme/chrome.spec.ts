import { describe, expect, it } from 'vitest'
import { resolveVariant } from './chrome'

/**
 * `isLightColorMode` itself needs a DOM and the renderer suite runs in node, so
 * what is pinned here is the precedence it feeds into — the part that is easy
 * to get wrong when a fourth appearance flag arrives.
 */
describe('resolveVariant', () => {
  it('reads dim and oled off the settings, with dim winning', () => {
    // Same rule as `buildXtermTheme` and the titlebar, so the editor cannot
    // disagree with the terminal sitting next to it.
    expect(resolveVariant(false, false)).toBe('dark')
    expect(resolveVariant(true, false)).toBe('oled')
    expect(resolveVariant(false, true)).toBe('dim')
    expect(resolveVariant(true, true)).toBe('dim')
  })

  it('lets light outrank both, because they are refinements of dark', () => {
    // A light editor with an OLED-black background would be unreadable, so
    // this precedence is a correctness constraint rather than a preference.
    expect(resolveVariant(false, false, true)).toBe('light')
    expect(resolveVariant(true, false, true)).toBe('light')
    expect(resolveVariant(false, true, true)).toBe('light')
    expect(resolveVariant(true, true, true)).toBe('light')
  })

  it('defaults to dark when the caller says nothing about light', () => {
    expect(resolveVariant(false, false)).toBe('dark')
  })
})
