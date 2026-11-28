import { describe, expect, it } from 'vitest'
import { dayLabel, timeMarks } from '../chatTimeMarks'

const NOW = new Date(2026, 10, 27, 12, 0).getTime()
const at = (d: number, h: number, m = 0): string => new Date(2026, 10, d, h, m).toISOString()

describe('dayLabel', () => {
  it('names today and yesterday', () => {
    expect(dayLabel(new Date(2026, 10, 27, 1).getTime(), NOW)).toBe('Today')
    expect(dayLabel(new Date(2026, 10, 26, 23).getTime(), NOW)).toBe('Yesterday')
  })
})

describe('timeMarks', () => {
  it('divides days and labels time after a quiet gap', () => {
    const marks = timeMarks(
      [
        { timestamp: at(26, 9) },
        { timestamp: at(26, 9, 5) },
        { timestamp: at(26, 10) },
        { timestamp: at(27, 8) }
      ],
      undefined,
      NOW
    )
    expect(marks[0].day).toBe('Yesterday')
    expect(marks[0].time).toBeTruthy()
    expect(marks[1]).toEqual({})
    expect(marks[2].day).toBeUndefined()
    expect(marks[2].time).toBeTruthy()
    expect(marks[3].day).toBe('Today')
  })

  it('gives a message that owns its time a divider but no label', () => {
    const marks = timeMarks([{ timestamp: at(27, 8), own: true }], (m) => m.own, NOW)
    expect(marks[0]).toEqual({ day: 'Today' })
  })

  it('skips an unparseable timestamp', () => {
    expect(timeMarks([{ timestamp: 'nope' }], undefined, NOW)).toEqual([{}])
  })
})
