// =============================================================================
// useInsightsHost — mutually exclusive coordinator for Insights (BR2)
// =============================================================================
// Single code path used by the Browser toolbar, <InsightsContent>, standalone
// InsightsPanel, and command palette actions. Enforces strict mutual exclusion
// per space: `hostMode` is always one of 'closed' | 'docked' | 'panel'.
// =============================================================================

import { useInsightsFeedStore, type InsightsTab } from '@renderer/stores/insightsFeed'
import { useLayoutStore } from '@renderer/stores/layout'
import { useSettingsStore } from '@renderer/stores/settings'
import type { InsightsDockEdge, InsightsHostMode } from '@shared/preview/insights'

export interface InsightsHostActionOptions {
  spaceId?: string | null
  ensureBrowserOpen?: boolean
}

export interface InsightsHost {
  hostModeFor: (spaceId?: string | null) => InsightsHostMode
  dockEdgeFor: (spaceId?: string | null) => InsightsDockEdge
  dockInBrowser: (opts?: InsightsHostActionOptions) => boolean
  closeDocked: (spaceId?: string | null) => void
  toggleDocked: (opts?: InsightsHostActionOptions) => void
  undockToPanel: (spaceId?: string | null) => boolean
  toggleDockEdge: (spaceId?: string | null) => void
  showTab: (tab: InsightsTab) => void
}

export function useInsightsHost(): InsightsHost {
  const feedStore = useInsightsFeedStore()
  const layoutStore = useLayoutStore()
  const settingsStore = useSettingsStore()

  function hostModeFor(spaceId?: string | null): InsightsHostMode {
    return feedStore.hostModeFor(spaceId)
  }

  function dockEdgeFor(spaceId?: string | null): InsightsDockEdge {
    const override = feedStore.dockEdgeOverrideFor(spaceId)
    if (override) return override
    return settingsStore.get('browser.insightsDefaultDock') === 'right' ? 'right' : 'bottom'
  }

  function dockInBrowser(opts?: InsightsHostActionOptions): boolean {
    if (!layoutStore.guardPanel('insights') || !layoutStore.guardPanel('preview')) return false
    const spaceId = opts?.spaceId
    // Set 'docked' BEFORE closing the standalone panel so onStandalonePanelClosed
    // never clobbers the transition back to 'closed'.
    feedStore.setHostMode('docked', spaceId)
    layoutStore.closePanel('insights')
    if (opts?.ensureBrowserOpen !== false) {
      layoutStore.ensurePanel('preview')
    }
    return true
  }

  function closeDocked(spaceId?: string | null): void {
    if (feedStore.hostModeFor(spaceId) === 'docked') {
      feedStore.setHostMode('closed', spaceId)
    }
  }

  function toggleDocked(opts?: InsightsHostActionOptions): void {
    const spaceId = opts?.spaceId
    const shouldClose =
      feedStore.hostModeFor(spaceId) === 'docked' &&
      (opts?.ensureBrowserOpen === false || layoutStore.isPanelOpen('preview'))
    if (shouldClose) {
      closeDocked(spaceId)
    } else {
      dockInBrowser(opts)
    }
  }

  function undockToPanel(spaceId?: string | null): boolean {
    if (!layoutStore.guardPanel('insights')) return false
    feedStore.setHostMode('panel', spaceId)
    layoutStore.ensurePanel('insights')
    if (!layoutStore.isPanelOpen('insights') && !layoutStore.isPoppedOut('insights')) {
      feedStore.setHostMode('closed', spaceId)
      return false
    }
    return true
  }

  function toggleDockEdge(spaceId?: string | null): void {
    const next: InsightsDockEdge = dockEdgeFor(spaceId) === 'bottom' ? 'right' : 'bottom'
    feedStore.setDockEdgeOverride(next, spaceId)
  }

  function showTab(tab: InsightsTab): void {
    feedStore.setActiveTab(tab)
    if (feedStore.hostMode === 'docked') {
      layoutStore.ensurePanel('preview')
    } else if (feedStore.hostMode === 'panel') {
      layoutStore.ensurePanel('insights')
    } else if (layoutStore.isPanelAvailable('preview')) {
      dockInBrowser()
    } else {
      undockToPanel()
    }
  }

  return {
    hostModeFor,
    dockEdgeFor,
    dockInBrowser,
    closeDocked,
    toggleDocked,
    undockToPanel,
    toggleDockEdge,
    showTab
  }
}
