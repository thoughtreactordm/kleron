import { describe, it, expect } from 'vitest'
import {
  formatCost,
  formatCostCompact,
  formatDuration,
  durationMs,
  runGroupEnd,
  runTotals,
  workSummary,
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
    expect(pageHistoryByDay([], HISTORY_PAGE_SIZE, justAfterMidnight)).toEqual({
      days: [],
      hidden: 0
    })
  })
})

describe('durationMs', () => {
  it('returns the span, clamped at zero, or undefined when it cannot be computed', () => {
    expect(durationMs(local(12, 9, 0), local(12, 9, 2))).toBe(120_000)
    expect(durationMs(local(12, 9, 2), local(12, 9, 0))).toBe(0)
    expect(durationMs(undefined, local(12))).toBeUndefined()
    expect(durationMs('not a date', local(12))).toBeUndefined()
  })
})

describe('runGroupEnd', () => {
  const now = new Date(2026, 9, 12, 10).getTime()

  it('runs a live conversation to now', () => {
    expect(runGroupEnd({ status: 'running', updatedAt: local(12, 9) }, now)).toBe(
      new Date(now).toISOString()
    )
    expect(runGroupEnd({ status: 'idle', updatedAt: local(12, 9) }, now)).toBe(
      new Date(now).toISOString()
    )
  })

  it('ends a finished conversation at its last activity', () => {
    expect(runGroupEnd({ status: 'done', updatedAt: local(12, 9) }, now)).toBe(local(12, 9))
    expect(runGroupEnd({ status: 'error', updatedAt: undefined }, now)).toBeUndefined()
  })
})

describe('runTotals', () => {
  const groups = [
    { updatedAt: local(12, 0, 2), costUsd: 0.5 },
    { updatedAt: local(12, 0, 1), costUsd: 0.25 },
    { updatedAt: local(11, 15), costUsd: 1 },
    { updatedAt: local(6, 0, 0), costUsd: 2 },
    { updatedAt: local(5, 23, 59), costUsd: 4 },
    { updatedAt: undefined, costUsd: 8 }
  ]

  it('counts today by local day of last activity', () => {
    const totals = runTotals(groups, justAfterMidnight)
    expect(totals.conversationsToday).toBe(2)
    expect(totals.costToday).toBeCloseTo(0.75)
  })

  it('sums the rolling week History covers, leaving older and undated out', () => {
    expect(runTotals(groups, justAfterMidnight).costThisWeek).toBeCloseTo(3.75)
  })

  it('is all zeros for no conversations', () => {
    expect(runTotals([], justAfterMidnight)).toEqual({
      conversationsToday: 0,
      costToday: 0,
      costThisWeek: 0
    })
  })
})

describe('workSummary', () => {
  const none = { subagents: 0, running: 0, failed: 0, abandoned: 0 }

  it('says only how many when everything finished cleanly', () => {
    expect(workSummary({ ...none, subagents: 3 })).toEqual([{ text: '3 subagents' }])
    expect(workSummary({ ...none, subagents: 1 })).toEqual([{ text: '1 subagent' }])
  })

  it('adds running, failed and interrupted parts only when they apply', () => {
    expect(workSummary({ subagents: 5, running: 1, failed: 2, abandoned: 1 })).toEqual([
      { text: '5 subagents' },
      { text: '1 running', tone: 'running' },
      { text: '2 failed', tone: 'failed' },
      { text: '1 interrupted', tone: 'muted' }
    ])
  })

  it('reports running background tasks with no subagents, and nothing at all as empty', () => {
    expect(workSummary({ ...none, running: 2 })).toEqual([{ text: '2 running', tone: 'running' }])
    expect(workSummary(none)).toEqual([])
  })
})
