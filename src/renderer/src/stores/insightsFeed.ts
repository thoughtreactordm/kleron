// =============================================================================
// Phase X — WS-E — useInsightsFeedStore
// =============================================================================
// Pinia store for the Insights Strip feed. Ingests InsightEvents from the
// main-process InsightsBridge via IPC, applies the search to the active tab,
// and provides the reactive state for the Insights panel.
//
// Named `insightsFeed` to avoid collision with the existing `insights` store
// (File Explorer insights mode — a separate feature).
//
// Reference: WS-E — Insights Strip §useInsightsStore
// =============================================================================

import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { InsightBatchItem, InsightEvent, InsightEventUpdate } from '@shared/preview/insights'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { spaceSlots } from '../composables/spaceScope'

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
  // Each live space keeps its own feed (WS35-11); `events` and the selection
  // are the shown space's, and events land in it. The tab, search and cap are
  // panel preferences, shared.
  const slots = spaceSlots(() => ({
    events: [] as InsightEvent[],
    selectedEventId: null as string | null
  }))
  const events = slots.field('events')
  const activeTab = ref<InsightsTab>('console')
  const searchQuery = ref('')
  const retentionCap = ref(1000)
  const selectedEventId = slots.field('selectedEventId')

  const consoleEvents = computed<InsightEvent[]>(() =>
    events.value.filter((e) => e.category === 'console' || e.category === 'error')
  )

  const networkEvents = computed<InsightEvent[]>(() =>
    events.value.filter((e) => e.category === 'network')
  )

  // The active tab's events matching the search. The tabs add their own
  // filters (console levels, HTTP status) on top.
  const filteredEvents = computed<InsightEvent[]>(() => {
    const query = searchQuery.value.toLowerCase()

    const base =
      activeTab.value === 'console'
        ? consoleEvents.value
        : activeTab.value === 'network'
          ? networkEvents.value
          : []

    if (!query) return base
    return base.filter((e) =>
      (e.summary + ' ' + getSearchableDetailText(e)).toLowerCase().includes(query)
    )
  })

  // The tab badges, off the per-tab lists rather than another pass each.
  const consoleEventCount = computed<number>(() => consoleEvents.value.length)
  const networkEventCount = computed<number>(() => networkEvents.value.length)

  const selectedEvent = computed<InsightEvent | null>(() => {
    if (!selectedEventId.value) return null
    return events.value.find((e) => e.id === selectedEventId.value) ?? null
  })

  /** Add one event and enforce the cap. */
  function ingest(event: InsightEvent): void {
    insert(event)
    evictOverflow()
  }

  // A dev server's first load can push ~1000 requests in a few batches, so a
  // batch inserts everything, then trims once: one splice instead of a shift
  // (which re-indexes the whole reactive array) per event past the cap.
  function applyBatch(items: InsightBatchItem[]): void {
    for (const item of items) {
      if (item.kind === 'event') insert(item.event)
      else update(item.update.id, item.update.patch)
    }
    evictOverflow()
  }

  function insert(event: InsightEvent): void {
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
  }

  /** FIFO eviction down to the retention cap, in one splice. */
  function evictOverflow(): void {
    const overflow = events.value.length - retentionCap.value
    if (overflow > 0) events.value.splice(0, overflow)
  }

  function update(id: string, patch: InsightEventUpdate['patch']): void {
    // Updates patch recent requests, so search from the newest end.
    const idx = events.value.findLastIndex((e) => e.id === id)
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

  function select(id: string | null): void {
    // Toggle off if re-selecting the same event
    selectedEventId.value = selectedEventId.value === id ? null : id
  }

  function setRetentionCap(n: number): void {
    retentionCap.value = n
    evictOverflow()
  }

  function clearAll(): void {
    events.value = []
    selectedEventId.value = null
  }

  /** Forget a closed space's feed. */
  function dropSpace(spaceId: string): void {
    slots.drop(spaceId)
  }

  return {
    events,
    activeTab,
    searchQuery,
    retentionCap,
    selectedEventId,
    consoleEvents,
    networkEvents,
    filteredEvents,
    consoleEventCount,
    networkEventCount,
    selectedEvent,
    ingest,
    applyBatch,
    update,
    resetForSession,
    setActiveTab,
    setSearchQuery,
    select,
    setRetentionCap,
    clearAll,
    dropSpace
  }
})

// A switch keeps every space's feed; a space's close drops its own.
useProjectLifecycle().onSpaceClose((spaceId) => {
  useInsightsFeedStore().dropSpace(spaceId)
})
