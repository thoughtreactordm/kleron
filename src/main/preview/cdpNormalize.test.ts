import { describe, it, expect } from 'vitest'
import {
  monotonicDurationMs,
  networkWallTimeMs,
  oneBasedLine,
  runtimeTimestampMs
} from './cdpNormalize'

describe('CDP clock conversions', () => {
  it('passes Runtime timestamps through as epoch ms', () => {
    // A real consoleAPICalled timestamp: already ms, not seconds.
    expect(runtimeTimestampMs(1_760_000_000_123.456)).toBe(1_760_000_000_123)
  })

  it('turns Network wallTime seconds into epoch ms', () => {
    expect(networkWallTimeMs(1_760_000_000.5, 0)).toBe(1_760_000_000_500)
  })

  it('falls back to receipt time without a wallTime', () => {
    expect(networkWallTimeMs(undefined, 42)).toBe(42)
  })

  it('puts console and network on one clock so they sort together', () => {
    const consoleAt = runtimeTimestampMs(1_760_000_000_200)
    const requestAt = networkWallTimeMs(1_760_000_000.1, 0)
    expect(requestAt).toBeLessThan(consoleAt)
    expect(consoleAt - requestAt).toBe(100)
  })

  it('measures durations on the monotonic clock', () => {
    expect(monotonicDurationMs(12.25, 12.5)).toBe(250)
    // Never negative, even if events arrive out of order.
    expect(monotonicDurationMs(5, 4)).toBe(0)
  })
})

describe('oneBasedLine', () => {
  it('shifts 0-based CDP lines and keeps line 0', () => {
    expect(oneBasedLine(0)).toBe(1)
    expect(oneBasedLine(41)).toBe(42)
  })

  it('drops missing or invalid lines', () => {
    expect(oneBasedLine(undefined)).toBeUndefined()
    expect(oneBasedLine(-1)).toBeUndefined()
  })
})
