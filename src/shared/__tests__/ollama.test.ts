import { describe, it, expect } from 'vitest'
import {
  OLLAMA_KEEP_ALIVE_DEFAULT,
  OLLAMA_KEEP_ALIVE_PRESETS,
  ollamaKeepAliveValue
} from '../ollama'

describe('ollamaKeepAliveValue', () => {
  it.each(['default', '', '   ', undefined, null, true, {}, NaN, Infinity])(
    'returns undefined for %s',
    (input) => {
      expect(ollamaKeepAliveValue(input)).toBeUndefined()
    }
  )

  it.each([
    ['0', 0],
    ['-1', -1],
    ['600', 600],
    [' 600 ', 600],
    [600, 600],
    [-1, -1]
  ])('returns number for %j -> %j', (input, expected) => {
    expect(ollamaKeepAliveValue(input)).toBe(expected)
  })

  it.each([
    ['5m', '5m'],
    ['30m', '30m'],
    ['1h', '1h'],
    ['1h30m', '1h30m'],
    ['-1m', '-1m'],
    ['500ms', '500ms'],
    [' 30m ', '30m']
  ])('returns string for %s -> %s', (input, expected) => {
    expect(ollamaKeepAliveValue(input)).toBe(expected)
  })

  it.each(['abc', '30 m', '5x', 'm', '1h foo'])('returns undefined for %s', (input) => {
    expect(ollamaKeepAliveValue(input)).toBeUndefined()
  })
})

describe('OLLAMA_KEEP_ALIVE_PRESETS', () => {
  it('has unique preset values', () => {
    const values = OLLAMA_KEEP_ALIVE_PRESETS.map((p) => p.value)
    expect(new Set(values).size).toBe(values.length)
  })

  it('maps every non-default preset to a defined value', () => {
    for (const preset of OLLAMA_KEEP_ALIVE_PRESETS) {
      if (preset.value === OLLAMA_KEEP_ALIVE_DEFAULT) {
        expect(ollamaKeepAliveValue(preset.value)).toBeUndefined()
      } else {
        expect(ollamaKeepAliveValue(preset.value)).toBeDefined()
      }
    }
  })
})
