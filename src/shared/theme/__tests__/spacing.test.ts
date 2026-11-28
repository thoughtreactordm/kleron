import { describe, expect, it } from 'vitest'
import {
  DEFAULT_THEME_ID,
  findTheme,
  isSpaced,
  panelGapPx,
  panelRadiusPx,
  resolveTheme,
  themeHex,
  windowChrome
} from '@shared/theme'

const gap = (value: string | undefined): number =>
  panelGapPx(new Map(value === undefined ? [] : [['shape.panelGap', value]]))

describe('panelGapPx', () => {
  it('reads px', () => {
    expect(gap('0px')).toBe(0)
    expect(gap('4px')).toBe(4)
    expect(gap(' 8px ')).toBe(8)
    expect(gap('8PX')).toBe(8)
  })

  it('reads rem against a 16px root', () => {
    expect(gap('0.25rem')).toBe(4)
    expect(gap('.5rem')).toBe(8)
    expect(gap('1rem')).toBe(16)
  })

  it('rounds to whole pixels', () => {
    expect(gap('4.4px')).toBe(4)
    expect(gap('0.3rem')).toBe(5)
  })

  it('treats junk as flush', () => {
    for (const junk of ['banana', '', '8', '8 px', '2em', '50%', '-4px', '4px 8px', 'px']) {
      expect(gap(junk), junk).toBe(0)
    }
    expect(gap(undefined)).toBe(0)
  })

  it('treats calc() and other functions as flush', () => {
    expect(gap('calc(4px + 4px)')).toBe(0)
    expect(gap('var(--x)')).toBe(0)
    expect(gap('min(8px, 1rem)')).toBe(0)
  })

  it('clamps to 0–24', () => {
    expect(gap('24px')).toBe(24)
    expect(gap('25px')).toBe(24)
    expect(gap('400px')).toBe(24)
    expect(gap('2rem')).toBe(24)
  })
})

const radius = (value: string | undefined): number =>
  panelRadiusPx(new Map(value === undefined ? [] : [['shape.radius', value]]))

describe('panelRadiusPx', () => {
  it('is three steps of the base radius (--radius-xl)', () => {
    expect(radius('0.25rem')).toBe(12)
    expect(radius('4px')).toBe(12)
    expect(radius('2px')).toBe(6)
    expect(radius('0px')).toBe(0)
  })

  it('treats junk as square', () => {
    for (const junk of ['banana', '', '4', 'calc(2px + 2px)', '-2px']) {
      expect(radius(junk), junk).toBe(0)
    }
    expect(radius(undefined)).toBe(0)
  })

  it('reads the default theme', () => {
    const resolved = resolveTheme({ theme: findTheme(DEFAULT_THEME_ID)!, mode: 'dark' })
    expect(panelRadiusPx(resolved.tokens)).toBe(12)
  })
})

describe('isSpaced', () => {
  it('is false for the default theme, which ships flush', () => {
    const resolved = resolveTheme({ theme: findTheme(DEFAULT_THEME_ID)!, mode: 'dark' })
    expect(resolved.tokens.get('shape.panelGap')).toBe('0px')
    expect(isSpaced(resolved.tokens)).toBe(false)
  })

  it('follows an override, and falls back to flush when it is junk', () => {
    const theme = findTheme(DEFAULT_THEME_ID)!
    const spaced = resolveTheme({ theme, mode: 'dark', overrides: { 'shape.panelGap': '6px' } })
    expect(isSpaced(spaced.tokens)).toBe(true)
    const junk = resolveTheme({ theme, mode: 'dark', overrides: { 'shape.panelGap': 'banana' } })
    expect(isSpaced(junk.tokens)).toBe(false)
  })
})

describe('windowChrome', () => {
  const theme = findTheme(DEFAULT_THEME_ID)!

  it('paints the window and titlebar with the base surface when flush', () => {
    const resolved = resolveTheme({ theme, mode: 'dark' })
    const hex = themeHex(resolved.tokens)
    const chrome = windowChrome(resolved)
    expect(chrome.background).toBe(hex.token('surface.base'))
    expect(chrome.titlebar).toBe(hex.token('surface.base'))
  })

  it('moves the window and titlebar onto the canvas when spaced (S11)', () => {
    for (const mode of ['light', 'dark'] as const) {
      const resolved = resolveTheme({ theme, mode, overrides: { 'shape.panelGap': '8px' } })
      const hex = themeHex(resolved.tokens)
      const chrome = windowChrome(resolved)
      expect(chrome.background, mode).toBe(hex.token('surface.canvas'))
      expect(chrome.titlebar, mode).toBe(hex.token('surface.canvas'))
      expect(chrome.background, mode).not.toBe(hex.token('surface.base'))
    }
  })

  it('keeps native views on the panel surface in both modes', () => {
    for (const overrides of [{}, { 'shape.panelGap': '8px' }] as Record<string, string>[]) {
      const resolved = resolveTheme({ theme, mode: 'dark', overrides })
      expect(windowChrome(resolved).view).toBe(themeHex(resolved.tokens).token('surface.base'))
    }
  })
})
