import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useInsightsFeedStore } from '@renderer/stores/insightsFeed'
import { shownSpaceId } from '@renderer/composables/spaceScope'

const mockSettingsData: Record<string, unknown> = {
  'browser.insightsDefaultDock': 'bottom'
}

vi.mock('@renderer/stores/settings', () => ({
  useSettingsStore: () => ({
    get: vi.fn((key: string) => mockSettingsData[key])
  })
}))

const mockLayout = {
  openPanels: new Set<string>(),
  poppedOut: new Set<string>(),
  availablePanels: new Set<string>(['preview', 'insights']),
  guardPanel: vi.fn((id: string) => mockLayout.availablePanels.has(id)),
  isPanelAvailable: vi.fn((id: string) => mockLayout.availablePanels.has(id)),
  isPanelOpen: vi.fn((id: string) => mockLayout.openPanels.has(id)),
  isPoppedOut: vi.fn((id: string) => mockLayout.poppedOut.has(id)),
  closePanel: vi.fn((id: string) => {
    const had = mockLayout.openPanels.delete(id)
    return had
  }),
  ensurePanel: vi.fn((id: string) => {
    if (mockLayout.availablePanels.has(id)) {
      mockLayout.openPanels.add(id)
    }
  })
}

vi.mock('@renderer/stores/layout', () => ({
  useLayoutStore: () => mockLayout
}))

const { useInsightsHost } = await import('../useInsightsHost')

describe('useInsightsHost (BR2 mutual exclusion)', () => {
  let feedStore: ReturnType<typeof useInsightsFeedStore>

  beforeEach(() => {
    shownSpaceId.value = 'space-1'
    mockLayout.openPanels.clear()
    mockLayout.poppedOut.clear()
    mockLayout.availablePanels = new Set(['preview', 'insights'])
    mockSettingsData['browser.insightsDefaultDock'] = 'bottom'
    vi.clearAllMocks()

    setActivePinia(createPinia())
    feedStore = useInsightsFeedStore()
  })

  it('dockInBrowser sets docked BEFORE closing standalone insights and ensures preview', () => {
    const callOrder: string[] = []
    mockLayout.openPanels.add('insights')
    mockLayout.closePanel.mockImplementationOnce((id: string) => {
      callOrder.push(`close:${id}:mode=${feedStore.hostModeFor('space-1')}`)
      mockLayout.openPanels.delete(id)
      return true
    })
    mockLayout.ensurePanel.mockImplementationOnce((id: string) => {
      callOrder.push(`ensure:${id}`)
      mockLayout.openPanels.add(id)
    })

    const host = useInsightsHost()
    expect(host.dockInBrowser({ spaceId: 'space-1' })).toBe(true)
    expect(feedStore.hostModeFor('space-1')).toBe('docked')
    expect(callOrder).toEqual(['close:insights:mode=docked', 'ensure:preview'])
  })

  it('undockToPanel sets panel mode and ensures standalone insights', () => {
    feedStore.setHostMode('docked', 'space-1')
    const host = useInsightsHost()
    expect(host.undockToPanel('space-1')).toBe(true)
    expect(feedStore.hostModeFor('space-1')).toBe('panel')
    expect(mockLayout.ensurePanel).toHaveBeenCalledWith('insights')
  })

  it('undockToPanel reverts to closed if standalone panel did not open', () => {
    mockLayout.ensurePanel.mockImplementationOnce(() => {
      // Simulate dockview not mounted / panel unable to open
    })
    const host = useInsightsHost()
    expect(host.undockToPanel('space-1')).toBe(false)
    expect(feedStore.hostModeFor('space-1')).toBe('closed')
  })

  it('toggleDocked cycles closed -> docked -> closed and panel -> docked', () => {
    mockLayout.openPanels.add('preview')
    const host = useInsightsHost()

    host.toggleDocked({ spaceId: 'space-1' })
    expect(feedStore.hostModeFor('space-1')).toBe('docked')

    host.toggleDocked({ spaceId: 'space-1' })
    expect(feedStore.hostModeFor('space-1')).toBe('closed')

    feedStore.setHostMode('panel', 'space-1')
    mockLayout.openPanels.add('insights')
    host.toggleDocked({ spaceId: 'space-1' })
    expect(feedStore.hostModeFor('space-1')).toBe('docked')
    expect(mockLayout.closePanel).toHaveBeenCalledWith('insights')
  })

  it('dockEdgeFor reads browser.insightsDefaultDock and honors per-space toggleDockEdge', () => {
    const host = useInsightsHost()
    expect(host.dockEdgeFor('space-1')).toBe('bottom')

    mockSettingsData['browser.insightsDefaultDock'] = 'right'
    expect(host.dockEdgeFor('space-1')).toBe('right')

    host.toggleDockEdge('space-1')
    expect(host.dockEdgeFor('space-1')).toBe('bottom')
    expect(host.dockEdgeFor('space-2')).toBe('right')
  })

  it('showTab focuses active host or docks in Browser when closed', () => {
    const host = useInsightsHost()

    host.showTab('network')
    expect(feedStore.activeTab).toBe('network')
    expect(feedStore.hostMode).toBe('docked')
    expect(mockLayout.ensurePanel).toHaveBeenCalledWith('preview')

    vi.clearAllMocks()
    host.undockToPanel()
    vi.clearAllMocks()

    host.showTab('storage')
    expect(feedStore.activeTab).toBe('storage')
    expect(mockLayout.ensurePanel).toHaveBeenCalledWith('insights')
  })
})
