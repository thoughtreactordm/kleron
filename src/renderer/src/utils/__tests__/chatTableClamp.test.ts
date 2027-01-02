import { describe, expect, it } from 'vitest'
import { foldTable } from '../chatTableClamp'

/** Bottom edges of `count` rows of one height, below a 40px header. */
const rows = (count: number, height: number): number[] =>
  Array.from({ length: count }, (_, i) => 40 + (i + 1) * height)

describe('foldTable', () => {
  it('leaves the usual comparison table alone', () => {
    expect(foldTable(rows(8, 40))).toBeNull()
    expect(foldTable(rows(8, 62))).toBeNull()
    expect(foldTable([])).toBeNull()
  })

  it('folds after ten rows and counts the rest', () => {
    expect(foldTable(rows(13, 40))).toEqual({
      height: 440,
      visibleRows: 10,
      cutsRow: false,
      label: 'Show 3 more rows'
    })
    expect(foldTable(rows(24, 40))?.label).toBe('Show 14 more rows')
  })

  it('folds earlier, between rows, when ten rows would pass 500px', () => {
    expect(foldTable(rows(24, 110))).toMatchObject({ height: 480, visibleRows: 4 })
  })

  it('cuts a first row that is too tall on its own and drops the row count', () => {
    const cut = { height: 500, visibleRows: 1, cutsRow: true, label: 'Show more' }
    expect(foldTable(rows(3, 900))).toEqual(cut)
    expect(foldTable(rows(1, 900))).toEqual(cut)
  })

  it('leaves a table alone when folding would hide less than 100px', () => {
    expect(foldTable(rows(12, 40))).toBeNull()
    expect(foldTable([250, 490, 589])).toBeNull()
    expect(foldTable([599])).toBeNull()
  })
})
