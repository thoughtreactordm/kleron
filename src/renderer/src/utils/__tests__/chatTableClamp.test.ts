import { describe, expect, it } from 'vitest'
import { foldTable } from '../chatTableClamp'

/** Bottom edges of `count` rows of one height, below a 40px header. */
const rows = (count: number, height: number): number[] =>
  Array.from({ length: count }, (_, i) => 40 + (i + 1) * height)

describe('foldTable', () => {
  it('leaves a table of up to five short rows alone', () => {
    expect(foldTable(rows(5, 40))).toBeNull()
    expect(foldTable([])).toBeNull()
  })

  it('folds after five rows and counts the rest', () => {
    expect(foldTable(rows(6, 40))).toEqual({
      height: 240,
      visibleRows: 5,
      cutsRow: false,
      label: 'Show 1 more row'
    })
    expect(foldTable(rows(24, 40))?.label).toBe('Show 19 more rows')
  })

  it('folds earlier, between rows, when five rows would pass 500px', () => {
    expect(foldTable(rows(24, 110))).toMatchObject({ height: 480, visibleRows: 4 })
  })

  it('cuts a first row that is too tall on its own and drops the row count', () => {
    const cut = { height: 500, visibleRows: 1, cutsRow: true, label: 'Show more' }
    expect(foldTable(rows(3, 900))).toEqual(cut)
    expect(foldTable(rows(1, 900))).toEqual(cut)
  })

  it('leaves a table alone when the hidden part is smaller than the button', () => {
    expect(foldTable([250, 490, 515])).toBeNull()
    expect(foldTable([520])).toBeNull()
  })
})
