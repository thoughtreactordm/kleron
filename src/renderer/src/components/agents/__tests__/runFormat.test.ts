import { describe, it, expect } from 'vitest'
import {
  formatCost,
  formatCostCompact,
  formatDuration,
  historyDayOf,
  pageHistoryByDay,
  HISTORY_PAGE_SIZE
} from '../runFormat'

describe('formatCost', () => {
  it('renders sub-dollar costs at 4dp so they do not collapse to $0.00', () => {
    expect(formatCost(0.0123)).toBe('$0.0123')
    expect(formatCost(0.0001)).toBe('$0.0001')
  })

  it('renders dollar-and-up costs at 2dp', () => {
    expect(formatCost(1)).toBe('$1.00')
    expect(formatCost(12.5)).toBe('$12.50')
  })

  it('renders zero / invalid as $0.00', () => {
    expect(formatCost(0)).toBe('$0.00')
    expect(formatCost(-5)).toBe('$0.00')
    expect(formatCost(NaN)).toBe('$0.00')
    expect(formatCost(Infinity)).toBe('$0.00')
  })
})

describe('formatCostCompact', () => {
  it('renders sub-cent costs as <$0.01', () => {
    expect(formatCostCompact(0.0001)).toBe('<$0.01')
    expect(formatCostCompact(0.0099)).toBe('<$0.01')
  })

  it('renders a cent and up at 2dp', () => {
    expect(formatCostCompact(0.01)).toBe('$0.01')
    expect(formatCostCompact(0.384)).toBe('$0.38')
    expect(formatCostCompact(12.5)).toBe('$12.50')
  })

  it('renders zero / invalid as $0.00', () => {
    expect(formatCostCompact(0)).toBe('$0.00')
    expect(formatCostCompact(-5)).toBe('$0.00')
    expect(formatCostCompact(NaN)).toBe('$0.00')
  })
})

describe('formatDuration', () => {
  const base = '2026-06-01T00:00:00.000Z'

  function plus(seconds: number): string {
    return new Date(Date.parse(base) + seconds * 1000).toISOString()
  }

  it('formats seconds-only spans', () => {
    expect(formatDuration(base, plus(45))).toBe('45s')
    expect(formatDuration(base, plus(0))).toBe('0s')
  })

  it('formats minute+second spans', () => {
    expect(formatDuration(base, plus(133))).toBe('2m 13s')
  })

  it('formats hour+minute spans, dropping seconds', () => {
    expect(formatDuration(base, plus(3600 + 4 * 60 + 30))).toBe('1h 4m')
  })

  it('clamps negative spans to 0s', () => {
    expect(formatDuration(plus(10), base)).toBe('0s')
  })

  it('returns a dash for missing or invalid timestamps', () => {
    expect(formatDuration(undefined, base)).toBe('—')
    expect(formatDuration(base, undefined)).toBe('—')
    expect(formatDuration('not-a-date', base)).toBe('—')
  })
})

// Local-time fixtures, so the day boundaries hold in any test timezone.
const local = (day: number, h = 12, m = 0): string => new Date(2026, 9, day, h, m).toISOString()
// 00:05 on Monday 12 Oct 2026, local time.
const justAfterMidnight = new Date(2026, 9, 12, 0, 5).getTime()

describe('historyDayOf', () => {
  it('splits today from yesterday at local midnight', () => {
    expect(historyDayOf(local(12, 0, 1), justAfterMidnight)).toBe('today')
    expect(historyDayOf(local(11, 23, 59), justAfterMidnight)).toBe('yesterday')
    expect(historyDayOf(local(11, 0, 0), justAfterMidnight)).toBe('yesterday')
  })

  it('moves a run from today to yesterday once midnight passes', () => {
    const before = new Date(2026, 9, 11, 23, 59).getTime()
    expect(historyDayOf(local(11, 9), before)).toBe('today')
    expect(historyDayOf(local(11, 9), justAfterMidnight)).toBe('yesterday')
  })

  it('treats the five days before yesterday as this week, then older', () => {
    expect(historyDayOf(local(10, 23, 59), justAfterMidnight)).toBe('week')
    expect(historyDayOf(local(6, 0, 0), justAfterMidnight)).toBe('week')
    expect(historyDayOf(local(5, 23, 59), justAfterMidnight)).toBe('older')
  })

  it('puts missing or invalid timestamps in older, future ones in today', () => {
    expect(historyDayOf(undefined, justAfterMidnight)).toBe('older')
    expect(historyDayOf('not a date', justAfterMidnight)).toBe('older')
    expect(historyDayOf(local(13), justAfterMidnight)).toBe('today')
  })
})

describe('pageHistoryByDay', () => {
  // Newest first: 3 today, 2 yesterday, none this week, 20 older.
  const items = [
    ...[3, 2, 1].map((h) => ({ updatedAt: local(12, 0, h) })),
    ...[20, 10].map((h) => ({ updatedAt: local(11, h) })),
    ...Array.from({ length: 20 }, (_, i) => ({ updatedAt: local(1, 20 - i) }))
  ]

  it('shows the newest page and counts the rest as hidden', () => {
    const { days, hidden } = pageHistoryByDay(items, HISTORY_PAGE_SIZE, justAfterMidnight)
    expect(days.reduce((n, d) => n + d.items.length, 0)).toBe(10)
    expect(hidden).toBe(15)
  })

  it('labels the day groups in order and skips empty ones', () => {
    const { days } = pageHistoryByDay(items, HISTORY_PAGE_SIZE, justAfterMidnight)
    expect(days.map((d) => [d.label, d.items.length])).toEqual([
      ['Today', 3],
      ['Yesterday', 2],
      ['Older', 5]
    ])
  })

  it('reveals one more page per step until nothing is hidden', () => {
    expect(pageHistoryByDay(items, 20, justAfterMidnight).hidden).toBe(5)
    const all = pageHistoryByDay(items, 30, justAfterMidnight)
    expect(all.hidden).toBe(0)
    expect(all.days.at(-1)?.items).toHaveLength(20)
  })

  it('returns nothing for an empty history', () => {
    expect(pageHistoryByDay([], HISTORY_PAGE_SIZE, justAfterMidnight)).toEqual({ days: [], hidden: 0 })
  })
})
