import { describe, expect, it } from 'vitest'
import type { WorkstreamConfig } from '../kanban'
import {
  computeNextWorkstreamOrdinal,
  deriveWorkstreamPrefix,
  fromBijectiveBase26,
  generateWorkstreamTag,
  hasProjectWorkstreamOverride,
  mergeWorkstreamConfig,
  normalizePartialWorkstreamConfig,
  parseWorkstreamTagOrdinal,
  stripMatchingGlobalWorkstreamConfig,
  suggestWorkstreamPrefixes,
  toBijectiveBase26,
  validateWorkstreamTextOverride
} from '../workstreamConfig'

const GLOBAL: WorkstreamConfig = {
  typeName: 'Workstream',
  typeInitial: 'W',
  numberingModel: 'alpha',
  forceAssignment: false
}

describe('workstreamConfig helpers', () => {
  describe('normalizePartialWorkstreamConfig', () => {
    it('keeps valid partial fields and trims text values', () => {
      expect(
        normalizePartialWorkstreamConfig({
          typeName: '  Phase  ',
          typeInitial: ' P ',
          numberingModel: 'integer'
        })
      ).toEqual({
        typeName: 'Phase',
        typeInitial: 'P',
        numberingModel: 'integer'
      })
    })

    it('drops empty or whitespace-only text fields so they reset to global', () => {
      expect(
        normalizePartialWorkstreamConfig({
          typeName: '   ',
          typeInitial: '',
          numberingModel: 'decimal'
        })
      ).toEqual({ numberingModel: 'decimal' })

      expect(normalizePartialWorkstreamConfig({ typeName: '  ', typeInitial: '' })).toBeUndefined()
    })

    it('ignores malformed fields in tolerant mode and throws in strict mode', () => {
      expect(
        normalizePartialWorkstreamConfig({
          typeName: 123,
          numberingModel: 'roman',
          forceAssignment: true
        })
      ).toEqual({ forceAssignment: true })

      expect(() =>
        normalizePartialWorkstreamConfig({ numberingModel: 'roman' }, { strict: true })
      ).toThrow(/Invalid workstream config/)
      expect(() => normalizePartialWorkstreamConfig({ typeName: 42 }, { strict: true })).toThrow(
        /Invalid workstream config/
      )
      expect(() => normalizePartialWorkstreamConfig('bad', { strict: true })).toThrow(
        /Invalid workstream config/
      )
    })
  })

  describe('stripMatchingGlobalWorkstreamConfig', () => {
    it('drops fields equal to global and keeps differing ones', () => {
      expect(
        stripMatchingGlobalWorkstreamConfig(
          {
            typeName: 'Workstream',
            typeInitial: 'WS',
            numberingModel: 'integer',
            forceAssignment: false
          },
          GLOBAL
        )
      ).toEqual({ typeInitial: 'WS', numberingModel: 'integer' })
    })

    it('returns undefined when every field equals global', () => {
      expect(stripMatchingGlobalWorkstreamConfig({ ...GLOBAL }, GLOBAL)).toBeUndefined()
    })
  })

  describe('mergeWorkstreamConfig & hasProjectWorkstreamOverride', () => {
    it('overlays only set project fields on top of global', () => {
      const partial = { typeInitial: 'WS', forceAssignment: true }
      expect(hasProjectWorkstreamOverride(partial)).toBe(true)
      expect(mergeWorkstreamConfig(GLOBAL, partial)).toEqual({
        typeName: 'Workstream',
        typeInitial: 'WS',
        numberingModel: 'alpha',
        forceAssignment: true
      })
    })

    it('falls back completely to global when project config is empty or absent', () => {
      expect(hasProjectWorkstreamOverride(undefined)).toBe(false)
      expect(hasProjectWorkstreamOverride({})).toBe(false)
      expect(mergeWorkstreamConfig(GLOBAL, undefined)).toEqual(GLOBAL)
    })
  })

  describe('validateWorkstreamTextOverride (OV7)', () => {
    it('trims typeInitial and resets when empty or equal to global', () => {
      expect(validateWorkstreamTextOverride('typeInitial', '  WS  ', 'W')).toEqual({
        value: 'WS',
        reset: false
      })
      expect(validateWorkstreamTextOverride('typeInitial', '', 'W')).toEqual({
        value: undefined,
        reset: true
      })
      expect(validateWorkstreamTextOverride('typeInitial', '   ', 'W')).toEqual({
        value: undefined,
        reset: true
      })
      expect(validateWorkstreamTextOverride('typeInitial', ' W ', 'W')).toEqual({
        value: undefined,
        reset: true
      })
    })

    it('rejects internal spaces in typeInitial with an inline error', () => {
      const res = validateWorkstreamTextOverride('typeInitial', 'W S', 'W')
      expect(res.value).toBeUndefined()
      expect(res.reset).toBe(false)
      expect(res.error).toBeTruthy()
    })

    it('accepts non-empty trimmed typeName and resets when empty or equal to global', () => {
      expect(validateWorkstreamTextOverride('typeName', '  Phase  ', 'Workstream')).toEqual({
        value: 'Phase',
        reset: false
      })
      expect(validateWorkstreamTextOverride('typeName', '', 'Workstream')).toEqual({
        value: undefined,
        reset: true
      })
      expect(validateWorkstreamTextOverride('typeName', 'Workstream', 'Workstream')).toEqual({
        value: undefined,
        reset: true
      })
    })

    it('flags whitespace-only typeName with an error and marks it for reset', () => {
      const res = validateWorkstreamTextOverride('typeName', '   ', 'Workstream')
      expect(res.value).toBeUndefined()
      expect(res.reset).toBe(true)
      expect(res.error).toBeTruthy()
    })
  })

  describe('deriveWorkstreamPrefix & suggestWorkstreamPrefixes (WS53-13)', () => {
    it('derives initials for hyphenated, underscored, and multi-word names (2-4 letters)', () => {
      expect(deriveWorkstreamPrefix('kleron-site')).toBe('KS')
      expect(deriveWorkstreamPrefix('my_web_app')).toBe('MWA')
      expect(deriveWorkstreamPrefix('north-star-core-api')).toBe('NSCA')
      expect(deriveWorkstreamPrefix('north-star-core-api-service')).toBe('NSCA')
      expect(deriveWorkstreamPrefix('my web app')).toBe('MWA')
    })

    it('splits camelCase and acronym boundaries', () => {
      expect(deriveWorkstreamPrefix('mediaTools')).toBe('MT')
      expect(deriveWorkstreamPrefix('myWebApp')).toBe('MWA')
      expect(deriveWorkstreamPrefix('APIGateway')).toBe('AG')
    })

    it('derives deterministic 2-4 uppercase letter abbreviations for single-word names', () => {
      expect(deriveWorkstreamPrefix('kleron')).toBe('KLR')
      expect(deriveWorkstreamPrefix('oscine')).toBe('OSC')
      expect(deriveWorkstreamPrefix('aurora')).toBe('AUR')
      expect(deriveWorkstreamPrefix('core')).toBe('CORE')
      expect(deriveWorkstreamPrefix('api')).toBe('API')
      expect(deriveWorkstreamPrefix('ui')).toBe('UI')
    })

    it('handles numeric, symbol-only, empty, and accented names cleanly', () => {
      expect(deriveWorkstreamPrefix('12345')).toBe('W')
      expect(deriveWorkstreamPrefix('---___!!!')).toBe('W')
      expect(deriveWorkstreamPrefix('')).toBe('W')
      expect(deriveWorkstreamPrefix(null)).toBe('W')
      expect(deriveWorkstreamPrefix(undefined)).toBe('W')
      expect(deriveWorkstreamPrefix('app2')).toBe('APP')
      expect(deriveWorkstreamPrefix('Café-Crème')).toBe('CC')
    })

    it('suggests unique 2-4 letter candidates with the primary default first', () => {
      const kleron = suggestWorkstreamPrefixes('kleron')
      expect(kleron[0]).toBe('KLR')
      expect(kleron).toContain('KL')
      expect(new Set(kleron).size).toBe(kleron.length)
      expect(kleron.every((c) => /^[A-Z]{2,4}$/.test(c))).toBe(true)

      const site = suggestWorkstreamPrefixes('kleron-site')
      expect(site[0]).toBe('KS')
      expect(site.length).toBeGreaterThanOrEqual(2)
      expect(site.every((c) => /^[A-Z]{2,4}$/.test(c))).toBe(true)

      expect(suggestWorkstreamPrefixes('123')).toEqual(['W'])
    })
  })

  describe('monotonic ordinal parsing & tag generation (WS53-13)', () => {
    it('round-trips bijective base-26 ordinals', () => {
      for (const [ordinal, letters] of [
        [1, 'A'],
        [26, 'Z'],
        [27, 'AA'],
        [28, 'AB'],
        [52, 'AZ'],
        [53, 'BA'],
        [702, 'ZZ'],
        [703, 'AAA']
      ] as const) {
        expect(toBijectiveBase26(ordinal)).toBe(letters)
        expect(fromBijectiveBase26(letters)).toBe(ordinal)
      }
      expect(fromBijectiveBase26('')).toBeNull()
      expect(fromBijectiveBase26('a')).toBeNull()
      expect(fromBijectiveBase26('12')).toBeNull()
    })

    it('parses alpha, integer, and decimal tags matching typeInitial', () => {
      expect(parseWorkstreamTagOrdinal('WA', 'W', 'alpha')).toBe(1)
      expect(parseWorkstreamTagOrdinal('WAB', 'W', 'alpha')).toBe(28)
      expect(parseWorkstreamTagOrdinal('WS1', 'WS', 'alpha')).toBeNull()

      expect(parseWorkstreamTagOrdinal('WS52', 'WS', 'integer')).toBe(52)
      expect(parseWorkstreamTagOrdinal('WS2.4', 'WS', 'integer')).toBeNull()
      expect(parseWorkstreamTagOrdinal('KLR52', 'WS', 'integer')).toBeNull()

      expect(parseWorkstreamTagOrdinal('KLR2', 'KLR', 'decimal')).toBe(2)
      expect(parseWorkstreamTagOrdinal('KLR2.4', 'KLR', 'decimal')).toBe(2)
      expect(parseWorkstreamTagOrdinal('KLR10.12', 'KLR', 'decimal')).toBe(10)
    })

    it('advances monotonically past gaps, decimal minors, and persisted high-water mark', () => {
      expect(
        computeNextWorkstreamOrdinal(['WS49', 'WS52'], {
          typeInitial: 'WS',
          numberingModel: 'integer'
        })
      ).toBe(53)

      expect(
        computeNextWorkstreamOrdinal(['KLR1', 'KLR2.4'], {
          typeInitial: 'KLR',
          numberingModel: 'decimal'
        })
      ).toBe(3)

      expect(
        computeNextWorkstreamOrdinal(['WA', 'WZ'], {
          typeInitial: 'W',
          numberingModel: 'alpha'
        })
      ).toBe(27)

      // Persisted high-water mark prevents reusing deleted latest ordinal.
      expect(
        computeNextWorkstreamOrdinal(
          ['WS1', 'WS2'],
          { typeInitial: 'WS', numberingModel: 'integer' },
          54
        )
      ).toBe(54)

      expect(generateWorkstreamTag(27, { typeInitial: 'W', numberingModel: 'alpha' })).toBe('WAA')
      expect(generateWorkstreamTag(53, { typeInitial: 'WS', numberingModel: 'decimal' })).toBe(
        'WS53'
      )
    })
  })
})
