import { describe, expect, it } from 'vitest'
import { clampTitle } from '../chat/shared'

describe('clampTitle', () => {
  it('keeps a short title as is, minus wrapping quotes and extra lines', () => {
    expect(clampTitle('  "Fix the tab overflow"\nsecond line')).toBe('Fix the tab overflow')
  })

  it('collapses whitespace', () => {
    expect(clampTitle('Fix   the\ttabs')).toBe('Fix the tabs')
  })

  it('cuts a long title at a word and ends it in an ellipsis', () => {
    const long =
      'Investigate why the chat tabs keep growing wider than the strip whenever a title is long'
    const out = clampTitle(long)
    expect(out.length).toBeLessThanOrEqual(60)
    expect(out.endsWith('…')).toBe(true)
    expect(long.startsWith(out.slice(0, -1))).toBe(true)
    expect(out.slice(0, -1).endsWith(' ')).toBe(false)
  })

  it('hard-cuts a long run with no spaces', () => {
    const out = clampTitle('x'.repeat(200))
    expect(out).toHaveLength(60)
    expect(out.endsWith('…')).toBe(true)
  })
})
