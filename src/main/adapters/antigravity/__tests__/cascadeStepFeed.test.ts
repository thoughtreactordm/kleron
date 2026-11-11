// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { CascadeStreamCache } from '../cascadeStepFeed'

describe('CascadeStreamCache context window', () => {
  it('keeps the latest reading and hands over a new object each time one arrives', () => {
    const cache = new CascadeStreamCache()
    expect(cache.contextWindow).toBeUndefined()

    cache.apply({
      status: 'CASCADE_RUN_STATUS_RUNNING',
      contextWindowUsage: { estimatedTokensUsed: 14806, maxContextTokens: 256000 }
    })
    const first = cache.contextWindow
    expect(first).toEqual({ usedTokens: 14806, maxTokens: 256000 })

    // Most frames carry no reading: the last one stands.
    cache.apply({ status: 'CASCADE_RUN_STATUS_RUNNING' })
    expect(cache.contextWindow).toBe(first)

    cache.apply({ contextWindowUsage: { estimatedTokensUsed: 20152, maxContextTokens: 256000 } })
    expect(cache.contextWindow).not.toBe(first)
    expect(cache.contextWindow).toEqual({ usedTokens: 20152, maxTokens: 256000 })
    // A frame repeating the same figures is not a new reading to report.
    const second = cache.contextWindow
    cache.apply({ contextWindowUsage: { estimatedTokensUsed: 20152, maxContextTokens: 256000 } })
    expect(cache.contextWindow).toBe(second)
  })

  it('ignores a reading with no budget', () => {
    const cache = new CascadeStreamCache()
    cache.apply({ contextWindowUsage: { estimatedTokensUsed: 5 } })
    expect(cache.contextWindow).toBeUndefined()
  })
})
