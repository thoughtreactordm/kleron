import { describe, it, expect } from 'vitest'
import { formatCost, formatDuration } from '../runFormat'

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
