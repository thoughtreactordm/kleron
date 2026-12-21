import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { useInsightsFeedStore } from '@renderer/stores/insightsFeed'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { resetInsightsFeedManagerForTests, useInsightsFeed } from '../useInsightsFeed'
import type { InsightBatchItem, InsightEvent } from '@shared/preview/insights'

function consoleEvent(id: string): InsightBatchItem {
  return {
    kind: 'event',
    event: {
      id,
      timestamp: 1,
      category: 'console',
      severity: 'info',
      sessionId: 's1',
      summary: id,
      detail: { category: 'console', level: 'log', args: [id] }
    } as InsightEvent
  }
}

describe('useInsightsFeed — ref-counted handoff (BR2)', () => {
  let batchHandler: ((items: InsightBatchItem[]) => void) | null = null
  const unsub = vi.fn()
  const insightsEnable = vi.fn(async () => {})
  const insightsDisable = vi.fn(async () => {})
  const onInsightBatch = vi.fn((cb: (items: InsightBatchItem[]) => void) => {
    batchHandler = cb
    return unsub
  })

  beforeEach(() => {
    vi.useFakeTimers()
    resetInsightsFeedManagerForTests()
    shownSpaceId.value = 'space-1'
    setActivePinia(createPinia())
    batchHandler = null
    vi.clearAllMocks()
    ;(globalThis as { window?: unknown }).window = {
      kleron: {
        preview: {
          onInsightBatch,
          insightsEnable,
          insightsDisable
        }
      }
    }
  })

  afterEach(() => {
    resetInsightsFeedManagerForTests()
    vi.useRealTimers()
  })

  it('keeps CDP enabled, listener single, and events intact across same-tick dock <-> panel swap', () => {
    const store = useInsightsFeedStore()
    const sessionA = ref<string | null>('s1')
    const scopeA = effectScope()
    scopeA.run(() => useInsightsFeed(sessionA, 'space-1'))

    expect(onInsightBatch).toHaveBeenCalledTimes(1)
    expect(insightsEnable).toHaveBeenCalledTimes(1)
    expect(insightsEnable).toHaveBeenCalledWith('s1')

    batchHandler?.([consoleEvent('e1')])
    store.select('e1')
    expect(store.events.map((e) => e.id)).toEqual(['e1'])
    expect(store.selectedEventId).toBe('e1')

    // Simulate unmounting docked Insights and immediately mounting standalone Insights
    scopeA.stop()
    const sessionB = ref<string | null>('s1')
    const scopeB = effectScope()
    scopeB.run(() => useInsightsFeed(sessionB, 'space-1'))

    vi.runAllTimers()

    expect(insightsDisable).not.toHaveBeenCalled()
    expect(insightsEnable).toHaveBeenCalledTimes(1)
    expect(onInsightBatch).toHaveBeenCalledTimes(1)
    expect(unsub).not.toHaveBeenCalled()
    expect(store.events.map((e) => e.id)).toEqual(['e1'])
    expect(store.selectedEventId).toBe('e1')

    // A new batch arrives once, never duplicated
    batchHandler?.([consoleEvent('e2')])
    expect(store.events.map((e) => e.id)).toEqual(['e1', 'e2'])

    // Unmounting with no replacement disables CDP and unsubscribes after grace timer
    scopeB.stop()
    expect(insightsDisable).not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(insightsDisable).toHaveBeenCalledTimes(1)
    expect(insightsDisable).toHaveBeenCalledWith('s1')
    expect(unsub).toHaveBeenCalledTimes(1)
  })

  it('clears events on tab switch without disabling the session Insights subscription', async () => {
    const store = useInsightsFeedStore()
    const sessionRef = ref<string | null>('s1')
    const tabRef = ref<string | null>('tab-a')
    const scope = effectScope()
    scope.run(() => useInsightsFeed(sessionRef, 'space-1', tabRef))

    batchHandler?.([
      {
        kind: 'event',
        event: {
          id: 'e-tab-a',
          timestamp: 1,
          category: 'console',
          severity: 'info',
          sessionId: 's1',
          tabId: 'tab-a',
          summary: 'from A',
          detail: { category: 'console', level: 'log', args: ['from A'] }
        } as InsightEvent
      }
    ])
    expect(store.events.map((e) => e.id)).toEqual(['e-tab-a'])

    tabRef.value = 'tab-b'
    await Promise.resolve()

    expect(store.events).toEqual([])
    expect(insightsDisable).not.toHaveBeenCalled()
    expect(insightsEnable).toHaveBeenCalledTimes(1)

    scope.stop()
    vi.runAllTimers()
  })
})
