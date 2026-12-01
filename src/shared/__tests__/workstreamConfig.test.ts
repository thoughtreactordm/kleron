import { describe, expect, it } from 'vitest'
import type { WorkstreamConfig } from '../kanban'
import {
  hasProjectWorkstreamOverride,
  mergeWorkstreamConfig,
  normalizePartialWorkstreamConfig,
  stripMatchingGlobalWorkstreamConfig,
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
})
