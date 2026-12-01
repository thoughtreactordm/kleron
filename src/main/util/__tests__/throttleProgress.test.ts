// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { throttleProgress } from '../throttleProgress'

describe('throttleProgress', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('passes the first update, holds a burst, and flushes the last', () => {
    const emit = vi.fn()
    const t = throttleProgress<number>(emit, { intervalMs: 100 })
    for (let i = 1; i <= 50; i++) t.push(i)
    expect(emit.mock.calls).toEqual([[1]])
    t.flush()
    expect(emit.mock.calls).toEqual([[1], [50]])
    t.flush()
    expect(emit).toHaveBeenCalledTimes(2)
  })

  it('lets an update through once the interval has elapsed', () => {
    const emit = vi.fn()
    const t = throttleProgress<number>(emit, { intervalMs: 100 })
    t.push(1)
    t.push(2)
    vi.advanceTimersByTime(100)
    t.push(3)
    expect(emit.mock.calls).toEqual([[1], [3]])
  })

  it('always passes a key change through immediately', () => {
    const emit = vi.fn()
    const t = throttleProgress<{ status: string }>(emit, { key: (p) => p.status })
    t.push({ status: 'pulling a' })
    t.push({ status: 'pulling a' })
    t.push({ status: 'verifying' })
    t.push({ status: 'success' })
    expect(emit.mock.calls.map(([p]) => p.status)).toEqual(['pulling a', 'verifying', 'success'])
  })

  it('with trailing, delivers the held update on its own once the interval passes', () => {
    const emit = vi.fn()
    const t = throttleProgress<number>(emit, { intervalMs: 16, trailing: true })
    t.push(1)
    t.push(2)
    t.push(3)
    expect(emit.mock.calls).toEqual([[1]])
    vi.advanceTimersByTime(16)
    expect(emit.mock.calls).toEqual([[1], [3]])
    vi.advanceTimersByTime(100)
    expect(emit).toHaveBeenCalledTimes(2)
  })

  it('with trailing, a flush sends the held update and cancels the timer', () => {
    const emit = vi.fn()
    const t = throttleProgress<number>(emit, { intervalMs: 16, trailing: true })
    t.push(1)
    t.push(2)
    t.flush()
    vi.advanceTimersByTime(100)
    expect(emit.mock.calls).toEqual([[1], [2]])
  })
})
