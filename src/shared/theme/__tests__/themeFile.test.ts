import { describe, expect, it } from 'vitest'
import {
  MAX_THEME_CSS_BYTES,
  MAX_THEME_NAME_LENGTH,
  THEME_SCHEMA_VERSION,
  isThemeDirty,
  isValidThemeId,
  slugifyThemeId,
  validateThemeCss,
  validateThemeFile,
  type KleronThemeFile
} from '../themeFile'
import { DEFAULT_THEME_ID } from '../themes'

function makeValidTheme(overrides: Partial<KleronThemeFile> = {}): KleronThemeFile {
  return {
    schemaVersion: THEME_SCHEMA_VERSION,
    id: 'midnight-amber',
    name: 'Midnight Amber',
    author: 'Ada',
    description: 'Deep slate with warm amber accents.',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    baseTheme: DEFAULT_THEME_ID,
    colorMode: 'dark',
    darkSurface: 'oled',
    tokens: {
      'color.primary': { mode: 'seed', seed: '#f59e0b' },
      'shape.radius': '0.375rem'
    },
    polish: { depth: true, sheen: false, glass: false },
    customCss: ':root { --demo: 1; }',
    ...overrides
  }
}

describe('themeFile', () => {
  describe('isValidThemeId / slugifyThemeId', () => {
    it('accepts valid theme IDs and rejects traversal or invalid characters', () => {
      expect(isValidThemeId('midnight-amber')).toBe(true)
      expect(isValidThemeId('a1_b2')).toBe(true)
      expect(isValidThemeId('../evil')).toBe(false)
      expect(isValidThemeId('UpperCase')).toBe(false)
      expect(isValidThemeId('-leading-hyphen')).toBe(false)
      expect(isValidThemeId('')).toBe(false)
      expect(isValidThemeId('a'.repeat(65))).toBe(false)
    })

    it('slugifies names and resolves collisions deterministically', () => {
      expect(slugifyThemeId('My Cool Theme!')).toBe('my-cool-theme')
      expect(slugifyThemeId('!!!')).toBe('custom-theme')
      const existing = new Set(['midnight', 'midnight-2'])
      expect(slugifyThemeId('Midnight', existing)).toBe('midnight-3')
      expect(slugifyThemeId('a'.repeat(100)).length).toBeLessThanOrEqual(56)
    })
  })

  describe('validateThemeFile', () => {
    it('accepts a valid theme file and normalizes optional fields', () => {
      const result = validateThemeFile({ ...makeValidTheme(), extraIgnored: true })
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.orphanTokens).toEqual([])
      expect(result.warnings).toEqual([])
      expect(result.theme.id).toBe('midnight-amber')
      expect(result.theme.polish).toEqual({ depth: true, sheen: false, glass: false })
      expect(result.theme.customCss).toBe(':root { --demo: 1; }')
      expect('extraIgnored' in result.theme).toBe(false)
    })

    it('rejects non-objects and unsupported schemaVersion', () => {
      expect(validateThemeFile(null)).toMatchObject({ ok: false, code: 'invalid-shape' })
      expect(validateThemeFile([])).toMatchObject({ ok: false, code: 'invalid-shape' })
      expect(validateThemeFile(makeValidTheme({ schemaVersion: 2 as 1 }))).toMatchObject({
        ok: false,
        code: 'unsupported-version'
      })
    })

    it('rejects invalid id and name values', () => {
      expect(validateThemeFile(makeValidTheme({ id: '../escape' }))).toMatchObject({
        ok: false,
        code: 'invalid-field'
      })
      expect(validateThemeFile(makeValidTheme({ name: '   ' }))).toMatchObject({
        ok: false,
        code: 'invalid-field'
      })
      expect(
        validateThemeFile(makeValidTheme({ name: 'x'.repeat(MAX_THEME_NAME_LENGTH + 1) }))
      ).toMatchObject({ ok: false, code: 'invalid-field' })
    })

    it('fills missing timestamps only when allowMissingTimestamps is true', () => {
      const raw = makeValidTheme() as unknown as Record<string, unknown>
      delete raw.createdAt
      delete raw.updatedAt
      expect(validateThemeFile(raw)).toMatchObject({ ok: false, code: 'invalid-field' })
      const allowed = validateThemeFile(raw, {
        allowMissingTimestamps: true,
        now: '2026-05-01T12:00:00.000Z'
      })
      expect(allowed.ok).toBe(true)
      if (!allowed.ok) return
      expect(allowed.theme.createdAt).toBe('2026-05-01T12:00:00.000Z')
      expect(allowed.theme.updatedAt).toBe('2026-05-01T12:00:00.000Z')
    })

    it('preserves unknown baseTheme and emits a fallback warning', () => {
      const result = validateThemeFile(makeValidTheme({ baseTheme: 'future-base' }))
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.theme.baseTheme).toBe('future-base')
      expect(result.warnings).toHaveLength(1)
      expect(result.warnings[0]).toContain('future-base')
    })

    it('rejects invalid colorMode, darkSurface, and polish values', () => {
      expect(validateThemeFile(makeValidTheme({ colorMode: 'sepia' as 'dark' }))).toMatchObject({
        ok: false,
        code: 'invalid-field'
      })
      expect(validateThemeFile(makeValidTheme({ darkSurface: 'matte' as 'dim' }))).toMatchObject({
        ok: false,
        code: 'invalid-field'
      })
      expect(
        validateThemeFile(
          makeValidTheme({
            polish: {
              depth: true,
              sheen: 'yes',
              glass: false
            } as unknown as KleronThemeFile['polish']
          })
        )
      ).toMatchObject({ ok: false, code: 'invalid-field' })
    })

    it('enforces ramp vs scalar kinds and rejects unsafe strings for known tokens', () => {
      expect(
        validateThemeFile(makeValidTheme({ tokens: { 'color.primary': '#ff0000' } }))
      ).toMatchObject({ ok: false, code: 'invalid-tokens' })
      expect(
        validateThemeFile(
          makeValidTheme({ tokens: { 'color.primary': { mode: 'seed', seed: 'not-a-color' } } })
        )
      ).toMatchObject({ ok: false, code: 'invalid-tokens' })
      expect(
        validateThemeFile(
          makeValidTheme({ tokens: { 'shape.radius': { mode: 'palette', palette: 'amber' } } })
        )
      ).toMatchObject({ ok: false, code: 'invalid-tokens' })
      expect(
        validateThemeFile(
          makeValidTheme({ tokens: { 'surface.base': '#000; } body { display: none' } })
        )
      ).toMatchObject({ ok: false, code: 'invalid-tokens' })
    })

    it('preserves safe unknown tokens as non-fatal orphans and rejects unsafe or typed ones', () => {
      const okResult = validateThemeFile(
        makeValidTheme({
          tokens: {
            'future.zebra': '#123456',
            'future.alpha': { mode: 'palette', palette: 'slate' }
          }
        })
      )
      expect(okResult.ok).toBe(true)
      if (!okResult.ok) return
      expect(okResult.orphanTokens).toEqual(['future.alpha', 'future.zebra'])
      expect(okResult.theme.tokens['future.zebra']).toBe('#123456')

      expect(
        validateThemeFile(makeValidTheme({ tokens: { 'future.bad': 'red; color: blue' } }))
      ).toMatchObject({ ok: false, code: 'invalid-tokens' })
      expect(
        validateThemeFile(makeValidTheme({ tokens: { 'future.num': 42 as unknown as string } }))
      ).toMatchObject({ ok: false, code: 'invalid-tokens' })
      expect(
        validateThemeFile(makeValidTheme({ tokens: JSON.parse('{"__proto__":"#000"}') }))
      ).toMatchObject({ ok: false, code: 'invalid-tokens' })
    })

    it('enforces the 128 KB UTF-8 customCss cap including multi-byte characters', () => {
      expect(validateThemeCss('a'.repeat(MAX_THEME_CSS_BYTES)).ok).toBe(true)
      expect(validateThemeCss('a'.repeat(MAX_THEME_CSS_BYTES + 1))).toMatchObject({
        ok: false,
        code: 'css-too-large'
      })
      // 4-byte emoji: 32769 emojis = 131076 bytes > 128 KB despite length < 131072
      const multibyte = '🎨'.repeat(MAX_THEME_CSS_BYTES / 4 + 1)
      expect(multibyte.length).toBeLessThan(MAX_THEME_CSS_BYTES)
      expect(validateThemeFile(makeValidTheme({ customCss: multibyte }))).toMatchObject({
        ok: false,
        code: 'css-too-large'
      })
      expect(validateThemeCss('bad\0css')).toMatchObject({ ok: false, code: 'invalid-field' })
    })
  })

  describe('isThemeDirty', () => {
    it('returns false when live state matches theme and true on any change', () => {
      const theme = makeValidTheme()
      const cleanLive = {
        baseTheme: theme.baseTheme,
        colorMode: 'dark' as const,
        darkSurface: 'oled' as const,
        tokens: {
          'color.primary': { mode: 'seed' as const, seed: '#f59e0b' },
          'shape.radius': '0.375rem'
        }
      }
      expect(isThemeDirty(theme, cleanLive)).toBe(false)
      expect(isThemeDirty(theme, { ...cleanLive, baseTheme: 'rose' })).toBe(true)
      expect(isThemeDirty(theme, { ...cleanLive, colorMode: 'light' })).toBe(true)
      expect(isThemeDirty(theme, { ...cleanLive, darkSurface: 'dim' })).toBe(true)
      expect(isThemeDirty(theme, { ...cleanLive, tokens: { 'shape.radius': '0.5rem' } })).toBe(true)
    })

    it('compares unknown baseTheme against DEFAULT_THEME_ID', () => {
      const theme = makeValidTheme({ baseTheme: 'unknown-future' })
      expect(
        isThemeDirty(theme, {
          baseTheme: DEFAULT_THEME_ID,
          colorMode: 'dark',
          darkSurface: 'oled',
          tokens: theme.tokens
        })
      ).toBe(false)
    })

    it('detects polish flag drift only when the theme bundles polish', () => {
      const withPolish = makeValidTheme({ polish: { depth: true, sheen: false, glass: false } })
      const baseLive = {
        baseTheme: withPolish.baseTheme,
        colorMode: 'dark' as const,
        darkSurface: 'oled' as const,
        tokens: withPolish.tokens
      }

      expect(
        isThemeDirty(withPolish, {
          ...baseLive,
          polish: { depth: true, sheen: false, glass: false }
        })
      ).toBe(false)
      expect(
        isThemeDirty(withPolish, {
          ...baseLive,
          polish: { depth: false, sheen: false, glass: false }
        })
      ).toBe(true)
      expect(
        isThemeDirty(withPolish, {
          ...baseLive,
          polish: { depth: true, sheen: true, glass: false }
        })
      ).toBe(true)
      expect(
        isThemeDirty(withPolish, {
          ...baseLive,
          polish: { depth: true, sheen: false, glass: true }
        })
      ).toBe(true)

      const withoutPolish = makeValidTheme({ polish: undefined })
      expect(
        isThemeDirty(withoutPolish, {
          ...baseLive,
          polish: { depth: true, sheen: true, glass: true }
        })
      ).toBe(false)

      const withCanvasOpts = makeValidTheme({
        polish: {
          depth: false,
          sheen: false,
          glass: true,
          glassCanvas: false,
          glassCanvasOpacity: 40
        }
      })
      expect(
        isThemeDirty(withCanvasOpts, {
          ...baseLive,
          polish: {
            depth: false,
            sheen: false,
            glass: true,
            glassCanvas: false,
            glassCanvasOpacity: 40
          }
        })
      ).toBe(false)
      expect(
        isThemeDirty(withCanvasOpts, {
          ...baseLive,
          polish: {
            depth: false,
            sheen: false,
            glass: true,
            glassCanvas: true,
            glassCanvasOpacity: 40
          }
        })
      ).toBe(true)
      expect(
        isThemeDirty(withCanvasOpts, {
          ...baseLive,
          polish: {
            depth: false,
            sheen: false,
            glass: true,
            glassCanvas: false,
            glassCanvasOpacity: 70
          }
        })
      ).toBe(true)
    })

    it('validates optional polish.glassCanvas and polish.glassCanvasOpacity bounds', () => {
      const valid = validateThemeFile(
        makeValidTheme({
          polish: {
            depth: false,
            sheen: false,
            glass: true,
            glassCanvas: false,
            glassCanvasOpacity: 55
          }
        })
      )
      expect(valid).toMatchObject({
        ok: true,
        theme: {
          polish: {
            depth: false,
            sheen: false,
            glass: true,
            glassCanvas: false,
            glassCanvasOpacity: 55
          }
        }
      })
      expect(
        validateThemeFile(
          makeValidTheme({
            polish: {
              depth: false,
              sheen: false,
              glass: true,
              glassCanvasOpacity: 101
            }
          })
        )
      ).toMatchObject({ ok: false, code: 'invalid-field' })
      expect(
        validateThemeFile(
          makeValidTheme({
            polish: {
              depth: false,
              sheen: false,
              glass: true,
              glassCanvas: 'yes' as unknown as boolean
            }
          })
        )
      ).toMatchObject({ ok: false, code: 'invalid-field' })
    })
  })
})
