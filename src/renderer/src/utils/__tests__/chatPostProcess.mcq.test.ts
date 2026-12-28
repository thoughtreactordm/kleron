import { describe, expect, it } from 'vitest'
import { extractMCQ } from '../chatPostProcess'

describe('extractMCQ', () => {
  it('keeps a trailing instruction out of the last choice', () => {
    const result = extractMCQ('Which one?\n\nA) Red\nB) Blue\n\nReply with the letter.')
    expect(result?.choices).toEqual([
      { key: 'A', text: 'Red' },
      { key: 'B', text: 'Blue' }
    ])
    expect(result?.trailing).toBe('Reply with the letter.')
  })

  it('still joins continuation lines of the last choice', () => {
    const result = extractMCQ('Which one?\n\nA) Red\nB) Blue\n   like the sky')
    expect(result?.choices[1]).toEqual({ key: 'B', text: 'Blue like the sky' })
    expect(result?.trailing).toBeUndefined()
  })
})
