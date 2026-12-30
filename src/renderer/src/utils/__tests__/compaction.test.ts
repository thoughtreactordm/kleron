import { describe, expect, it } from 'vitest'
import { formatCompactTokens } from '../compaction'

describe('formatCompactTokens', () => {
  it('carries into millions when the thousands would round to 1000k', () => {
    expect(formatCompactTokens(999_499)).toBe('999k')
    expect(formatCompactTokens(999_500)).toBe('1.0M')
  })
})
