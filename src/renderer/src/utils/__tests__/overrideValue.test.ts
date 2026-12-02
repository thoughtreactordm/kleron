import { describe, expect, it } from 'vitest'
import { overrideFor, withOverride } from '../overrideValue'

describe('overrideFor', () => {
  it('keeps a value that differs from the inherited one, trimmed', () => {
    expect(overrideFor('  qwen3  ', 'llama3.2')).toBe('qwen3')
  })

  it('drops a value equal to the inherited one', () => {
    expect(overrideFor('llama3.2', 'llama3.2')).toBeUndefined()
    expect(overrideFor(' llama3.2 ', 'llama3.2')).toBeUndefined()
  })

  it('drops an empty value', () => {
    expect(overrideFor('', 'llama3.2')).toBeUndefined()
    expect(overrideFor('   ', 'llama3.2')).toBeUndefined()
    expect(overrideFor(null, 'llama3.2')).toBeUndefined()
    expect(overrideFor(undefined, 'llama3.2')).toBeUndefined()
  })
})

describe('withOverride', () => {
  const starred = 'llama3.2'

  it('stores a feature model that differs from the starred one', () => {
    expect(withOverride({}, 'tabNaming', 'qwen3', starred)).toEqual({ tabNaming: 'qwen3' })
  })

  it('drops the key when set equal to the starred model', () => {
    expect(withOverride({ tabNaming: 'qwen3' }, 'tabNaming', starred, starred)).toEqual({})
  })

  it('reverts by removing the key and leaves the others alone', () => {
    const before = { tabNaming: 'qwen3', commitDraft: 'phi4' }
    expect(withOverride(before, 'tabNaming', undefined, starred)).toEqual({ commitDraft: 'phi4' })
    expect(before).toEqual({ tabNaming: 'qwen3', commitDraft: 'phi4' })
  })

  it('handles a missing record', () => {
    expect(withOverride(undefined, 'commitDraft', 'phi4', starred)).toEqual({ commitDraft: 'phi4' })
    expect(withOverride(null, 'commitDraft', undefined, starred)).toEqual({})
  })

  it('an override stays put when the star moves to another model', () => {
    // The stored record holds only real overrides, so re-starring doesn't touch it.
    const stored = withOverride({}, 'tabNaming', 'qwen3', starred)
    expect(stored).toEqual({ tabNaming: 'qwen3' })
    // Starring the overridden model and then re-picking it drops it.
    expect(withOverride(stored, 'tabNaming', 'qwen3', 'qwen3')).toEqual({})
  })
})
