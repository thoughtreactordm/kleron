import { describe, expect, it } from 'vitest'
import { BUILT_IN_THEMES, contrastRatio, parseColor, selectTheme } from '../../theme'
import { buildAnnotationOverlayTheme, parseHexRgb, pickBestForeground } from '../annotationTheme'

const HEX_RE = /^#[0-9a-f]{6}$/i

describe('annotationTheme', () => {
  it('parses valid hex colours into clamped RGB channels', () => {
    expect(parseHexRgb('#3b82f6')).toEqual({ r: 59, g: 130, b: 246 })
    expect(parseHexRgb('f59e0b')).toEqual({ r: 245, g: 158, b: 11 })
    expect(parseHexRgb('bad')).toEqual({ r: 128, g: 128, b: 128 })
  })

  it('picks the highest-contrast foreground candidate', () => {
    expect(pickBestForeground('#111827', ['#18181b', '#f8fafc', '#4b5563'])).toBe('#f8fafc')
    expect(pickBestForeground('#f8fafc', ['#ffffff', '#0f172a', '#cbd5e1'])).toBe('#0f172a')
  })

  it('builds valid, high-contrast overlay themes across all built-in themes and modes', () => {
    for (const def of BUILT_IN_THEMES) {
      for (const mode of ['light', 'dark'] as const) {
        const selected = selectTheme({ themeId: def.id, mode })
        const overlay = buildAnnotationOverlayTheme(selected)

        expect(overlay.mode).toBe(mode)
        expect(overlay.primaryHex).toMatch(HEX_RE)
        expect(overlay.primaryStrongHex).toMatch(HEX_RE)
        expect(overlay.textHex).toMatch(HEX_RE)
        expect(overlay.textStrongHex).toMatch(HEX_RE)
        expect(overlay.surfaceHex).toMatch(HEX_RE)
        expect(overlay.surfaceElevatedHex).toMatch(HEX_RE)
        expect(overlay.borderHex).toMatch(HEX_RE)
        expect(overlay.textBaseHex).toMatch(HEX_RE)
        expect(overlay.textMutedHex).toMatch(HEX_RE)
        expect(overlay.onPrimaryHex).toMatch(HEX_RE)
        expect(overlay.onTextHex).toMatch(HEX_RE)

        expect(overlay.primaryRgb).toEqual(parseHexRgb(overlay.primaryHex))
        expect(overlay.textRgb).toEqual(parseHexRgb(overlay.textHex))
        expect(overlay.fontSans.length).toBeGreaterThan(0)
        expect(overlay.fontMono.length).toBeGreaterThan(0)
        expect(overlay.radius.length).toBeGreaterThan(0)

        const primaryBg = parseColor(overlay.primaryHex)!
        const primaryFg = parseColor(overlay.onPrimaryHex)!
        expect(contrastRatio(primaryFg, primaryBg)).toBeGreaterThanOrEqual(3)

        const textBg = parseColor(overlay.textHex)!
        const textFg = parseColor(overlay.onTextHex)!
        expect(contrastRatio(textFg, textBg)).toBeGreaterThanOrEqual(3)
      }
    }
  })
})
