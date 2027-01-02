import { describe, expect, it } from 'vitest'
import { compareStartup, median } from '../startup-compare.mjs'

const ready = (...values: number[]): Array<{ ready: number }> =>
  values.map((value) => ({ ready: value }))

describe('startup comparison', () => {
  it('takes the median of odd and even samples', () => {
    expect(median([9, 1, 5])).toBe(5)
    expect(median([1, 2, 4, 9])).toBe(3)
  })

  it('reports a metric that is slower in both the median and the best start', () => {
    expect(compareStartup(ready(1000, 1010, 1100), ready(1300, 1310, 1400), 15)).toEqual([
      { metric: 'ready', before: 1010, after: 1310, percent: 30 }
    ])
  })

  it('accepts a change inside the threshold, and a faster build', () => {
    expect(compareStartup(ready(1000, 1010), ready(1100, 1110), 15)).toEqual([])
    expect(compareStartup(ready(1000, 1010), ready(500, 510), 15)).toEqual([])
  })

  it('ignores loaded runs when the best start is as fast as before', () => {
    expect(compareStartup(ready(1000, 1010, 1020), ready(1005, 1900, 2000), 15)).toEqual([])
  })

  it('ignores a large percentage of a tiny number', () => {
    expect(compareStartup(ready(20, 20), ready(50, 50), 15)).toEqual([])
  })
})
