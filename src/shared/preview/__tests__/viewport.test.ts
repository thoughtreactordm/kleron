import { describe, expect, it } from 'vitest'
import {
  VIEWPORT_MAX_DIM,
  VIEWPORT_MIN_DIM,
  VIEWPORT_PRESETS,
  clampViewportDimension,
  computeViewportFit,
  isFixedViewport,
  matchViewportPreset,
  rotateViewportSpec,
  viewportSpecFromPreset
} from '../preview'
import { classifyA11yCategory } from '../insights'

describe('viewport helpers (BR4)', () => {
  it('defines the standard responsive and device presets', () => {
    expect(VIEWPORT_PRESETS.map((p) => p.id)).toEqual([
      'responsive',
      'mobile-sm',
      'mobile-lg',
      'tablet',
      'desktop'
    ])
  })

  it('clamps custom viewport dimensions to valid CDP bounds', () => {
    expect(clampViewportDimension(10)).toBe(VIEWPORT_MIN_DIM)
    expect(clampViewportDimension(9999)).toBe(VIEWPORT_MAX_DIM)
    expect(clampViewportDimension(390.6)).toBe(391)
    expect(clampViewportDimension(Number.NaN)).toBe(VIEWPORT_MIN_DIM)
  })

  it('creates responsive and fixed ViewportSpec values from presets', () => {
    expect(viewportSpecFromPreset('responsive')).toBeNull()
    expect(viewportSpecFromPreset('responsive', 2)).toEqual({
      presetId: 'responsive',
      width: 0,
      height: 0,
      deviceScaleFactor: 2,
      mobile: false
    })
    expect(viewportSpecFromPreset('mobile-sm')).toEqual({
      presetId: 'mobile-sm',
      width: 375,
      height: 667,
      deviceScaleFactor: 2,
      mobile: true,
      rotated: false
    })
    expect(viewportSpecFromPreset('tablet', 3)).toEqual({
      presetId: 'tablet',
      width: 768,
      height: 1024,
      deviceScaleFactor: 3,
      mobile: true,
      rotated: false
    })
  })

  it('distinguishes fixed viewports from responsive/null overrides', () => {
    expect(isFixedViewport(null)).toBe(false)
    expect(isFixedViewport(undefined)).toBe(false)
    expect(isFixedViewport(viewportSpecFromPreset('responsive', 2))).toBe(false)
    expect(isFixedViewport(viewportSpecFromPreset('mobile-lg'))).toBe(true)
  })

  it('rotates fixed viewports and matches normal or rotated presets', () => {
    const mobile = viewportSpecFromPreset('mobile-sm')!
    const rotated = rotateViewportSpec(mobile)
    expect(rotated).toMatchObject({ width: 667, height: 375, rotated: true })
    expect(matchViewportPreset(375, 667, true)).toEqual({ presetId: 'mobile-sm', rotated: false })
    expect(matchViewportPreset(667, 375, true)).toEqual({ presetId: 'mobile-sm', rotated: true })
    expect(matchViewportPreset(1000, 700, false)).toEqual({ presetId: 'custom', rotated: false })
  })

  it('scales down emulated viewports when wider or taller than the panel stage', () => {
    const desktop = viewportSpecFromPreset('desktop')!
    const fitSmall = computeViewportFit(672, 500, desktop)
    expect(fitSmall.emulated).toBe(true)
    expect(fitSmall.scale).toBeCloseTo(0.5, 4)
    expect(fitSmall.displayWidth).toBe(640)
    expect(fitSmall.displayHeight).toBe(400)

    const mobile = viewportSpecFromPreset('mobile-sm')!
    const fitLarge = computeViewportFit(1200, 900, mobile)
    expect(fitLarge.scale).toBe(1)
    expect(fitLarge.displayWidth).toBe(375)
    expect(fitLarge.displayHeight).toBe(667)

    const fitResponsive = computeViewportFit(800, 600, null)
    expect(fitResponsive).toEqual({
      emulated: false,
      displayWidth: 800,
      displayHeight: 600,
      scale: 1
    })
  })
})

describe('classifyA11yCategory (BR5)', () => {
  it('classifies common axe rules and tags', () => {
    expect(classifyA11yCategory('color-contrast')).toBe('contrast')
    expect(classifyA11yCategory('custom-palette', ['cat.color'])).toBe('contrast')
    expect(classifyA11yCategory('heading-order')).toBe('headings')
    expect(classifyA11yCategory('landmark-one-main')).toBe('landmarks')
    expect(classifyA11yCategory('tabindex')).toBe('keyboard')
    expect(classifyA11yCategory('aria-required-attr')).toBe('aria')
    expect(classifyA11yCategory('button-name')).toBe('aria')
    expect(classifyA11yCategory('document-title')).toBe('aria')
    expect(classifyA11yCategory('unknown-rule')).toBe('other')
  })
})
