import { it, expect, vi } from 'vitest'
import { CodexUsage, discoverModels, accountSnapshot } from '../telemetry'

it('replaces cumulative snapshots across tool turns, resume and compaction', () => {
  // Numeric token_count captures only. Cached and reasoning counts overlap.
  function counts([
    inputTokens,
    cachedInputTokens,
    outputTokens,
    reasoningOutputTokens,
    totalTokens
  ]: number[]): Record<string, number> {
    return { inputTokens, cachedInputTokens, outputTokens, reasoningOutputTokens, totalTokens }
  }
  const a = {
    total: counts([3180267, 3048448, 23188, 4992, 3203455]),
    last: counts([112691, 111360, 255, 85, 112946])
  }
  const b = {
    total: counts([4160599, 4008960, 27673, 6971, 4188272]),
    last: counts([127399, 125696, 223, 155, 127622])
  }
  const c = {
    total: counts([9718485, 9417472, 53316, 16763, 9771801]),
    last: counts([27589, 26368, 457, 73, 28046])
  }
  const usage = new CodexUsage(false)
  usage.begin()
  expect(usage.update(a)).toMatchObject({ turnInputTokens: 3180267, contextUsedTokens: 112946 })
  usage.begin()
  const second = usage.update(b)
  expect(usage.update(b)).toEqual(second)
  expect(second).toMatchObject({
    turnInputTokens: 980332,
    turnOutputTokens: 4485,
    turnCacheReadTokens: 960512,
    inputTokens: 4160599,
    outputTokens: 27673,
    contextUsedTokens: 127622
  })
  expect(second).not.toHaveProperty('costUsd')
  const resumed = new CodexUsage(true)
  resumed.begin()
  expect(resumed.update(b)?.turnInputTokens).toBeUndefined()
  resumed.begin()
  expect(resumed.update(c)).toMatchObject({
    contextUsedTokens: 28046,
    inputTokens: 9718485,
    turnInputTokens: 5557886
  })
})
it('filters unsupported levels and hidden models across pages', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce({ data: [{ model: 'hidden', hidden: true }], nextCursor: 'next' })
    .mockResolvedValueOnce({
      data: [
        {
          model: 'new',
          supportedReasoningEfforts: [{ reasoningEffort: 'high' }, { reasoningEffort: 'max' }]
        }
      ]
    })
  expect(await discoverModels({ request })).toMatchObject([{ model: 'new', efforts: ['high'] }])
})
it('drops all account details on logout', () => {
  const limits = {
    planType: 'plus',
    primary: { usedPercent: 20, windowDurationMins: 300, resetsAt: 2100000000 }
  }
  expect(accountSnapshot('chatgpt', limits).windows).toMatchObject([
    { percentUsed: 20, windowMinutes: 300, resetsAt: 2100000000000 }
  ])
  expect(accountSnapshot(null, limits)).toMatchObject({
    signedOut: true,
    windows: [],
    planName: null,
    credits: []
  })
})
