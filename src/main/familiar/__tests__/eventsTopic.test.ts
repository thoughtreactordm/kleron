import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { eventsTopic } from '../eventsTopic'

describe('eventsTopic', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('sends the first seq at once and the newest held one when the window closes', () => {
    const sent: [string, number][] = []
    const topic = eventsTopic((runId, seq) => sent.push([runId, seq]), 250)
    topic.push('r1', 1)
    topic.push('r1', 2)
    topic.push('r1', 3)
    expect(sent).toEqual([['r1', 1]])
    vi.advanceTimersByTime(250)
    expect(sent).toEqual([
      ['r1', 1],
      ['r1', 3]
    ])
    // The trailing send opened a new window; a quiet one closes without sending.
    vi.advanceTimersByTime(250)
    topic.push('r1', 4)
    expect(sent.at(-1)).toEqual(['r1', 4])
    topic.dispose()
  })

  it('keeps a window per run', () => {
    const sent: [string, number][] = []
    const topic = eventsTopic((runId, seq) => sent.push([runId, seq]), 250)
    topic.push('r1', 1)
    topic.push('r2', 7)
    topic.push('r1', 2)
    expect(sent).toEqual([
      ['r1', 1],
      ['r2', 7]
    ])
    vi.advanceTimersByTime(250)
    expect(sent.at(-1)).toEqual(['r1', 2])
    expect(sent).toHaveLength(3)
    topic.dispose()
  })

  it('sends nothing after dispose', () => {
    const sent: [string, number][] = []
    const topic = eventsTopic((runId, seq) => sent.push([runId, seq]), 250)
    topic.push('r1', 1)
    topic.push('r1', 2)
    topic.dispose()
    vi.advanceTimersByTime(1000)
    expect(sent).toEqual([['r1', 1]])
  })
})
