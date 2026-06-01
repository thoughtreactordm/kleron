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
import { ref, computed } from 'vue'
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

export const useInsightsFeedStore = defineStore('insightsFeed', () => {
  const events = ref<InsightEvent[]>([])
  const activeTab = ref<InsightsTab>('console')
  const activeCategories = ref<Set<InsightCategory>>(new Set<InsightCategory>())
  const severityFloor = ref<InsightSeverity>('info')
  const searchQuery = ref('')
  const retentionCap = ref(1000)
  const selectedEventId = ref<string | null>(null)

  const consoleEvents = computed<InsightEvent[]>(() =>
    events.value.filter((e) => e.category === 'console' || e.category === 'error')
  )

  const networkEvents = computed<InsightEvent[]>(() =>
    events.value.filter((e) => e.category === 'network')
  )

  const filteredEvents = computed<InsightEvent[]>(() => {
    const floorOrd = SEVERITY_ORDER[severityFloor.value]
    const query = searchQuery.value.toLowerCase()

    const base =
      activeTab.value === 'console'
        ? consoleEvents.value
        : activeTab.value === 'network'
          ? networkEvents.value
          : []

    return base.filter((e) => {
      if (SEVERITY_ORDER[e.severity] < floorOrd) return false
      if (query) {
        const haystack = (e.summary + ' ' + getSearchableDetailText(e)).toLowerCase()
        if (!haystack.includes(query)) return false
      }
      return true
    })
  })

  const consoleEventCount = computed<number>(
    () => events.value.filter((e) => e.category === 'console' || e.category === 'error').length
  )

  const networkEventCount = computed<number>(
    () => events.value.filter((e) => e.category === 'network').length
  )

  const categoryCounts = computed<Record<InsightCategory, number>>(() => {
    const counts: Record<InsightCategory, number> = { error: 0, network: 0, console: 0, a11y: 0 }
    for (const e of events.value) {
      counts[e.category]++
    }
    return counts
  })

  const selectedEvent = computed<InsightEvent | null>(() => {
    if (!selectedEventId.value) return null
    return events.value.find((e) => e.id === selectedEventId.value) ?? null
  })

  function ingest(event: InsightEvent): void {
    // Insert in timestamp order (events usually arrive in order, so
    // appending is the common case). Binary search only if out of order.
    if (
      events.value.length === 0 ||
      event.timestamp >= events.value[events.value.length - 1].timestamp
    ) {
      events.value.push(event)
    } else {
      // Out-of-order: find insertion point
      let lo = 0
      let hi = events.value.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (events.value[mid].timestamp <= event.timestamp) lo = mid + 1
        else hi = mid
      }
      events.value.splice(lo, 0, event)
    }

    // FIFO eviction
    while (events.value.length > retentionCap.value) {
      events.value.shift()
    }
  }

  function update(id: string, patch: InsightEventUpdate['patch']): void {
    const idx = events.value.findIndex((e) => e.id === id)
    if (idx === -1) return
    const event = events.value[idx]

    // Apply top-level patches
    if (patch.severity !== undefined) event.severity = patch.severity
    if (patch.summary !== undefined) event.summary = patch.summary

    // Merge detail patches (for network lifecycle updates)
    if (patch.detail && event.detail.category === 'network') {
      Object.assign(event.detail, patch.detail)
    }
  }

  function resetForSession(sessionId: string): void {
    void sessionId
    events.value = []
    selectedEventId.value = null
  }

  function setActiveTab(tab: InsightsTab): void {
    activeTab.value = tab
    selectedEventId.value = null
  }

  function setSearchQuery(query: string): void {
    searchQuery.value = query
  }

  function setSeverityFloor(severity: InsightSeverity): void {
    severityFloor.value = severity
  }

  function select(id: string | null): void {
    // Toggle off if re-selecting the same event
    selectedEventId.value = selectedEventId.value === id ? null : id
  }

  function setRetentionCap(n: number): void {
    retentionCap.value = n
    // Enforce cap immediately
    while (events.value.length > retentionCap.value) {
      events.value.shift()
    }
  }

  function toggleCategory(category: InsightCategory): void {
    if (activeCategories.value.has(category)) {
      activeCategories.value.delete(category)
    } else {
      activeCategories.value.add(category)
    }
  }

  function clearAll(): void {
    events.value = []
    selectedEventId.value = null
  }

  return {
    events,
    activeTab,
    activeCategories,
    severityFloor,
    searchQuery,
    retentionCap,
    selectedEventId,
    consoleEvents,
    networkEvents,
    filteredEvents,
    consoleEventCount,
    networkEventCount,
    categoryCounts,
    selectedEvent,
    ingest,
    update,
    resetForSession,
    setActiveTab,
    setSearchQuery,
    setSeverityFloor,
    select,
    setRetentionCap,
    toggleCategory,
    clearAll
  }
})

// Register project lifecycle cleanup
const lifecycle = useProjectLifecycle()
lifecycle.onProjectClose(() => {
  const store = useInsightsFeedStore()
  store.clearAll()
})
