import { describe, expect, it } from 'vitest'
import type { DynamicTimerConfig } from '@shared/wellbeing'
import { formatMinutes, insertTimerAt, timerSummary } from '../wellbeingTimers'

const timer = (id: string): DynamicTimerConfig => ({
  id,
  name: id,
  message: '',
  color: 'info',
  intervalMinutes: 30,
  brutalMode: false,
  enabled: true
})

describe('wellbeing timer rows (WS45-4)', () => {
  it('summarises intervals and the daily alert', () => {
    expect(timerSummary('posture', 45)).toBe('every 45 min')
    expect(timerSummary('getUp', 120)).toBe('every 2 h')
    expect(timerSummary('custom-id', 90)).toBe('every 1 h 30 min')
    expect(timerSummary('extremeUsage', 8)).toBe('after 8 h today')
    expect(formatMinutes(1)).toBe('1 min')
  })

  it('Undo puts a deleted timer back where it was', () => {
    const rest = { a: timer('a'), c: timer('c') }
    expect(Object.keys(insertTimerAt(rest, timer('b'), 1))).toEqual(['a', 'b', 'c'])
    expect(Object.keys(insertTimerAt(rest, timer('b'), 0))).toEqual(['b', 'a', 'c'])
    expect(Object.keys(insertTimerAt(rest, timer('b'), 9))).toEqual(['a', 'c', 'b'])
  })
})
