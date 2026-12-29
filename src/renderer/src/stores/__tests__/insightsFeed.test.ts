import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useInsightsFeedStore } from '../insightsFeed'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import type { A11yAuditResult, InsightBatchItem, InsightEvent } from '@shared/preview/insights'

function request(id: string, timestamp: number): InsightEvent {
  return {
    id,
    timestamp,
    category: 'network',
    severity: 'info',
    sessionId: 's1',
    summary: `GET /${id}`,
    detail: { category: 'network', method: 'GET', url: `http://localhost/${id}` }
  } as InsightEvent
}

const eventItem = (event: InsightEvent): InsightBatchItem => ({ kind: 'event', event })

describe('insightsFeed — applyBatch', () => {
  let store: ReturnType<typeof useInsightsFeedStore>

  beforeEach(() => {
    setActivePinia(createPinia())
    store = useInsightsFeedStore()
  })

  it('trims a batch past the cap down to the newest events', () => {
    store.setRetentionCap(3)
    store.applyBatch([1, 2, 3, 4, 5].map((n) => eventItem(request(`r${n}`, n))))
    expect(store.events.map((e) => e.id)).toEqual(['r3', 'r4', 'r5'])
    expect(store.networkEventCount).toBe(3)
  })

  it('applies an update to an event earlier in the same batch', () => {
    store.applyBatch([
      eventItem(request('r1', 1)),
      {
        kind: 'update',
        update: { id: 'r1', patch: { detail: { status: 404 } } }
      } as InsightBatchItem
    ])
    expect(store.events[0].detail).toMatchObject({ status: 404 })
  })

  it('keeps timestamp order when an event arrives late', () => {
    store.applyBatch([eventItem(request('r2', 2)), eventItem(request('r1', 1))])
    expect(store.events.map((e) => e.id)).toEqual(['r1', 'r2'])
  })
})

describe('insightsFeed — clearActiveTab', () => {
  it.each([
    ['console', ['net']],
    ['network', ['log', 'err']],
    ['storage', ['log', 'err', 'net']]
  ] as const)('on %s keeps what the other tabs show', (tab, kept) => {
    setActivePinia(createPinia())
    const store = useInsightsFeedStore()
    store.applyBatch([
      eventItem({ ...request('log', 1), category: 'console' }),
      eventItem({ ...request('err', 2), category: 'error' }),
      eventItem(request('net', 3))
    ])
    store.setActiveTab(tab)
    store.clearActiveTab()
    expect(store.events.map((e) => e.id)).toEqual(kept)
  })
})

describe('insightsFeed — host mode & preserved state (BR2)', () => {
  let store: ReturnType<typeof useInsightsFeedStore>

  beforeEach(() => {
    shownSpaceId.value = 'space-a'
    setActivePinia(createPinia())
    store = useInsightsFeedStore()
  })

  it('tracks hostMode transitions without clobbering docked on standalone close', () => {
    expect(store.hostModeFor('space-a')).toBe('closed')
    store.setHostMode('docked', 'space-a')
    expect(store.hostModeFor('space-a')).toBe('docked')

    store.onStandalonePanelOpened('space-a')
    expect(store.hostModeFor('space-a')).toBe('panel')

    // Transition panel -> docked, then Dockview fires remove for standalone
    store.setHostMode('docked', 'space-a')
    store.onStandalonePanelClosed('space-a')
    expect(store.hostModeFor('space-a')).toBe('docked')

    // Closing standalone while mode is 'panel' returns to 'closed'
    store.onStandalonePanelOpened('space-a')
    store.onStandalonePanelClosed('space-a')
    expect(store.hostModeFor('space-a')).toBe('closed')
  })

  it('isolates hostMode and dockEdgeOverride per space', () => {
    store.setHostMode('docked', 'space-a')
    store.setDockEdgeOverride('right', 'space-a')

    expect(store.hostModeFor('space-b')).toBe('closed')
    expect(store.dockEdgeOverrideFor('space-b')).toBeNull()

    shownSpaceId.value = 'space-b'
    expect(store.hostMode).toBe('closed')
    expect(store.dockEdgeOverride).toBeNull()

    shownSpaceId.value = 'space-a'
    expect(store.hostMode).toBe('docked')
    expect(store.dockEdgeOverride).toBe('right')
  })

  it('preserves events on same sessionId and clears on new sessionId', () => {
    store.syncSession('s1', 'space-a')
    store.applyBatch([eventItem(request('r1', 1))])
    store.select('r1')

    store.syncSession('s1', 'space-a')
    expect(store.events.map((e) => e.id)).toEqual(['r1'])
    expect(store.selectedEventId).toBe('r1')

    store.syncSession('s2', 'space-a')
    expect(store.events).toEqual([])
    expect(store.selectedEventId).toBeNull()
  })

  it('clears feed on active tab switch and drops stale events from previous tab', () => {
    store.syncSession('s1', 'space-a', 'tab-1')
    store.applyBatch([eventItem({ ...request('r1', 1), tabId: 'tab-1' })])
    expect(store.events.map((e) => e.id)).toEqual(['r1'])

    store.syncSession('s1', 'space-a', 'tab-2')
    expect(store.events).toEqual([])

    store.applyBatch([
      eventItem({ ...request('stale', 2), tabId: 'tab-1' }),
      eventItem({ ...request('fresh', 3), tabId: 'tab-2' })
    ])
    expect(store.events.map((e) => e.id)).toEqual(['fresh'])
  })

  it('applies default tab only once and retains lifted filter state', () => {
    store.applyDefaultTabOnce('network')
    expect(store.activeTab).toBe('network')

    store.setActiveTab('storage')
    store.applyDefaultTabOnce('console')
    expect(store.activeTab).toBe('storage')

    store.toggleConsoleLevel('debug')
    store.setNetworkStatusFilter('4xx')
    store.setStorageType('sessionStorage')
    store.setStorageSearch('token')

    expect(store.consoleHiddenLevels.has('debug')).toBe(true)
    expect(store.networkStatusFilter).toBe('4xx')
    expect(store.storageType).toBe('sessionStorage')
    expect(store.storageSearch).toBe('token')
  })
})

describe('insightsFeed — accessibility audit tab (BR5)', () => {
  let store: ReturnType<typeof useInsightsFeedStore>

  const sampleResult = (tabId: string, url = 'http://localhost:5173'): A11yAuditResult => ({
    sessionId: 's1',
    tabId,
    url,
    auditedAt: 1000,
    durationMs: 42,
    engine: 'axe+cdp',
    passedRulesCount: 10,
    counts: { critical: 1, serious: 0, moderate: 1, minor: 0 },
    findings: [
      {
        id: 'button-name:0',
        ruleId: 'button-name',
        impact: 'critical',
        category: 'aria',
        summary: 'Buttons must have discernible text',
        selector: '#save',
        snippet: '<button id="save"></button>',
        sourceBinding: { file: 'src/Save.vue', line: 12, column: 3 }
      },
      {
        id: 'color-contrast:1',
        ruleId: 'color-contrast',
        impact: 'moderate',
        category: 'contrast',
        summary: 'Low contrast label',
        selector: '.hint',
        snippet: '<span class="hint">Note</span>'
      }
    ]
  })

  beforeEach(() => {
    shownSpaceId.value = 'space-a'
    setActivePinia(createPinia())
    store = useInsightsFeedStore()
    store.syncSession('s1', 'space-a', 'tab-1')
  })

  it('stores audit results per tab and clears them only on session change', async () => {
    const runMock = async (): Promise<A11yAuditResult> => sampleResult('tab-1')
    ;(window as unknown as { kleron?: unknown }).kleron = {
      preview: { runA11yAudit: runMock }
    }

    await store.runA11yAudit('s1', 'tab-1', 'space-a')
    expect(store.a11yFindingCount).toBe(2)

    store.syncSession('s1', 'space-a', 'tab-2')
    expect(store.a11yFindingCount).toBe(0)

    store.syncSession('s1', 'space-a', 'tab-1')
    expect(store.a11yFindingCount).toBe(2)

    store.syncSession('s2', 'space-a', 'tab-1')
    expect(store.a11yFindingCount).toBe(0)
  })

  it('ignores stale audit responses after a newer run starts', async () => {
    let resolveFirst!: (val: A11yAuditResult) => void
    let resolveSecond!: (val: A11yAuditResult) => void
    let calls = 0
    ;(window as unknown as { kleron?: unknown }).kleron = {
      preview: {
        runA11yAudit: () => {
          calls += 1
          return new Promise<A11yAuditResult>((resolve) => {
            if (calls === 1) resolveFirst = resolve
            else resolveSecond = resolve
          })
        }
      }
    }

    const first = store.runA11yAudit('s1', 'tab-1', 'space-a')
    const second = store.runA11yAudit('s1', 'tab-1', 'space-a')

    resolveSecond(sampleResult('tab-1', 'http://localhost:5173/new'))
    await second
    resolveFirst(sampleResult('tab-1', 'http://localhost:5173/old'))
    await first

    expect(store.a11yResult?.url).toBe('http://localhost:5173/new')
  })

  it('filters findings by impact, category, and search query and clears when activeTab is a11y', async () => {
    ;(window as unknown as { kleron?: unknown }).kleron = {
      preview: { runA11yAudit: async () => sampleResult('tab-1') }
    }

    await store.runA11yAudit('s1', 'tab-1', 'space-a')
    expect(store.a11yFilteredFindings).toHaveLength(2)

    store.toggleA11yImpact('critical')
    expect(store.a11yFilteredFindings.map((f) => f.ruleId)).toEqual(['color-contrast'])

    store.resetA11yFilters()
    store.setA11yCategoryFilter('aria')
    expect(store.a11yFilteredFindings.map((f) => f.ruleId)).toEqual(['button-name'])

    store.setA11ySearch('Save.vue')
    expect(store.a11yFilteredFindings).toHaveLength(1)

    store.setA11ySearch('missing')
    expect(store.a11yFilteredFindings).toHaveLength(0)

    store.setActiveTab('a11y')
    store.clearActiveTab()
    expect(store.a11yFindingCount).toBe(0)
  })
})
