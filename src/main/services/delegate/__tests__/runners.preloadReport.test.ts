import { describe, expect, it } from 'vitest'
import { composeDelegate } from '../runners'

// WS2-26: what the preload budget did to each doc is reported, not hidden.

const big = { label: 'big.md', content: 'x'.repeat(5000) }
const late = { label: 'late.md', content: 'y'.repeat(5000) }

describe('composeDelegate preload report', () => {
  it('reports nothing when no docs were preloaded', () => {
    expect(composeDelegate(undefined, 'task')).toEqual({ message: 'task' })
  })

  it('reports a doc that fitted whole', () => {
    const { message, preload } = composeDelegate(
      [{ label: 'a.md', content: 'alpha' }],
      'task',
      10_000
    )

    expect(message).toContain('alpha')
    expect(message.endsWith('task')).toBe(true)
    expect(preload).toMatchObject({ truncated: [], omitted: [] })
    expect(preload!.includedBytes).toBeGreaterThan(0)
    expect(preload!.budgetBytes).toBeGreaterThan(preload!.includedBytes)
  })

  it('names the doc cut short and the doc left out', () => {
    const { message, preload } = composeDelegate([big, late], 'task', 4000)

    expect(preload!.truncated).toEqual(['big.md'])
    expect(preload!.omitted).toEqual(['late.md'])
    expect(preload!.includedBytes).toBeLessThanOrEqual(4000)
    expect(message).toContain('late.md')
  })

  it('reports every doc as left out when nothing fits', () => {
    const { message, preload } = composeDelegate([big, late], 'task', 0)

    expect(message).toBe('task')
    expect(preload).toMatchObject({
      includedBytes: 0,
      truncated: [],
      omitted: ['big.md', 'late.md']
    })
  })
})
