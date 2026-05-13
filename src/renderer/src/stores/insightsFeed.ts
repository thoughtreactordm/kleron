// =============================================================================
// Phase X — WS-E — useInsightsFeedStore
// =============================================================================
// Pinia store for the Insights Strip feed. Ingests InsightEvents from the
// main-process InsightsBridge via IPC, applies category/severity/search
// filtering, and provides the reactive state for the InsightsStrip UI.
//
// Named `insightsFeed` to avoid collision with the existing `insights` store
// (File Explorer insights mode — a separate feature).
//
// Reference: WS-E — Insights Strip §useInsightsStore
// =============================================================================

import { defineStore } from 'pinia'
import type {
  InsightCategory,
  InsightEvent,
  InsightEventUpdate,
  InsightSeverity
} from '@shared/builder/insights'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'

const SEVERITY_ORDER: Record<InsightSeverity, number> = {
  info: 0,
  warn: 1,
  error: 2
}

/** Fields searched per category (beyond the universal `summary`). */
function getSearchableDetailText(event: InsightEvent): string {
  const d = event.detail
  switch (d.category) {
    case 'error':
      return d.message
    case 'network':
      return `${d.method} ${d.url}`
    case 'console':
      return d.args.join(' ')
    case 'a11y':
      return `${d.ruleId} ${d.help} ${d.targetSelector}`
  }
}

export type InsightsTab = 'console' | 'network' | 'storage'

interface State {
  events: InsightEvent[]
  activeTab: InsightsTab
  activeCategories: Set<InsightCategory>
  severityFloor: InsightSeverity
  searchQuery: string
  retentionCap: number
  selectedEventId: string | null
}

export const useInsightsFeedStore = defineStore('insightsFeed', {
  state: (): State => ({
    events: [],
    activeTab: 'console',
    activeCategories: new Set<InsightCategory>(),
    severityFloor: 'info',
    searchQuery: '',
    retentionCap: 1000,
    selectedEventId: null
  }),

  getters: {
    consoleEvents(state): InsightEvent[] {
      return state.events.filter((e) => e.category === 'console' || e.category === 'error')
    },

    networkEvents(state): InsightEvent[] {
      return state.events.filter((e) => e.category === 'network')
    },

    filteredEvents(state): InsightEvent[] {
      const floorOrd = SEVERITY_ORDER[state.severityFloor]
      const query = state.searchQuery.toLowerCase()

      const base =
        state.activeTab === 'console'
          ? this.consoleEvents
          : state.activeTab === 'network'
            ? this.networkEvents
            : []

      return base.filter((e) => {
        if (SEVERITY_ORDER[e.severity] < floorOrd) return false
        if (query) {
          const haystack = (e.summary + ' ' + getSearchableDetailText(e)).toLowerCase()
          if (!haystack.includes(query)) return false
        }
        return true
      })
    },

    consoleEventCount(state): number {
      return state.events.filter((e) => e.category === 'console' || e.category === 'error').length
    },

    networkEventCount(state): number {
      return state.events.filter((e) => e.category === 'network').length
    },

    categoryCounts(state): Record<InsightCategory, number> {
      const counts: Record<InsightCategory, number> = { error: 0, network: 0, console: 0, a11y: 0 }
      for (const e of state.events) {
        counts[e.category]++
      }
      return counts
    },

    selectedEvent(state): InsightEvent | null {
      if (!state.selectedEventId) return null
      return state.events.find((e) => e.id === state.selectedEventId) ?? null
    }
  },

  actions: {
    ingest(event: InsightEvent): void {
      // Insert in timestamp order (events usually arrive in order, so
      // appending is the common case). Binary search only if out of order.
      if (
        this.events.length === 0 ||
        event.timestamp >= this.events[this.events.length - 1].timestamp
      ) {
        this.events.push(event)
      } else {
        // Out-of-order: find insertion point
        let lo = 0
        let hi = this.events.length
        while (lo < hi) {
          const mid = (lo + hi) >>> 1
          if (this.events[mid].timestamp <= event.timestamp) lo = mid + 1
          else hi = mid
        }
        this.events.splice(lo, 0, event)
      }

      // FIFO eviction
      while (this.events.length > this.retentionCap) {
        this.events.shift()
      }
    },

    update(id: string, patch: InsightEventUpdate['patch']): void {
      const idx = this.events.findIndex((e) => e.id === id)
      if (idx === -1) return
      const event = this.events[idx]

      // Apply top-level patches
      if (patch.severity !== undefined) event.severity = patch.severity
      if (patch.summary !== undefined) event.summary = patch.summary

      // Merge detail patches (for network lifecycle updates)
      if (patch.detail && event.detail.category === 'network') {
        Object.assign(event.detail, patch.detail)
      }
    },

    resetForSession(sessionId: string): void {
      void sessionId
      this.events = []
      this.selectedEventId = null
    },

    setActiveTab(tab: InsightsTab): void {
      this.activeTab = tab
      this.selectedEventId = null
    },

    setSearchQuery(query: string): void {
      this.searchQuery = query
    },

    setSeverityFloor(severity: InsightSeverity): void {
      this.severityFloor = severity
    },

    select(id: string | null): void {
      // Toggle off if re-selecting the same event
      this.selectedEventId = this.selectedEventId === id ? null : id
    },

    setRetentionCap(n: number): void {
      this.retentionCap = n
      // Enforce cap immediately
      while (this.events.length > this.retentionCap) {
        this.events.shift()
      }
    },

    toggleCategory(category: InsightCategory): void {
      if (this.activeCategories.has(category)) {
        this.activeCategories.delete(category)
      } else {
        this.activeCategories.add(category)
      }
    },

    clearAll(): void {
      this.events = []
      this.selectedEventId = null
    }
  }
})

// Register project lifecycle cleanup
const lifecycle = useProjectLifecycle()
lifecycle.onProjectClose(() => {
  const store = useInsightsFeedStore()
  store.clearAll()
})
