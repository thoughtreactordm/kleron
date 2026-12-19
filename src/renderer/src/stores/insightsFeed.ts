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
import type {
  InsightBatchItem,
  InsightEvent,
  InsightEventUpdate,
  InsightsDockEdge,
  InsightsHostMode
} from '@shared/preview/insights'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { spaceSlots } from '../composables/spaceScope'

export type { InsightsHostMode, InsightsDockEdge }
export type ConsoleLevel = 'log' | 'info' | 'warn' | 'error' | 'debug'
export type NetworkStatusFilter = 'all' | '2xx' | '3xx' | '4xx' | '5xx' | 'failed'
export type StorageType = 'localStorage' | 'sessionStorage'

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
  // Each live space keeps its own feed and Insights host mode (WS35-11, BR2);
  // `events`, selection, and hostMode are the shown space's, while tab/filter
  // preferences and retention cap stay shared across dock <-> undock swaps.
  const slots = spaceSlots(() => ({
    events: [] as InsightEvent[],
    selectedEventId: null as string | null,
    hostMode: 'closed' as InsightsHostMode,
    dockEdgeOverride: null as InsightsDockEdge | null,
    lastSessionId: null as string | null,
    lastTabId: null as string | null
  }))
  const events = slots.field('events')
  const activeTab = ref<InsightsTab>('console')
  let defaultTabApplied = false
  const searchQuery = ref('')
  const retentionCap = ref(1000)
  const selectedEventId = slots.field('selectedEventId')
  const hostMode = slots.field('hostMode')
  const dockEdgeOverride = slots.field('dockEdgeOverride')
  const consoleHiddenLevels = ref<Set<ConsoleLevel>>(new Set())
  const networkStatusFilter = ref<NetworkStatusFilter>('all')
  const storageType = ref<StorageType>('localStorage')
  const storageSearch = ref('')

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
    // Drop stale events emitted for a tab that is no longer active in the shown space.
    if (event.tabId && slots.shown.lastTabId && event.tabId !== slots.shown.lastTabId) {
      return
    }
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

  interface InsightsSpaceSlot {
    events: InsightEvent[]
    selectedEventId: string | null
    hostMode: InsightsHostMode
    dockEdgeOverride: InsightsDockEdge | null
    lastSessionId: string | null
    lastTabId: string | null
  }

  function slotFor(spaceId?: string | null): InsightsSpaceSlot {
    return spaceId != null ? slots.for(spaceId) : slots.shown
  }

  function hostModeFor(spaceId?: string | null): InsightsHostMode {
    return spaceId != null ? (slots.peek(spaceId)?.hostMode ?? 'closed') : slots.shown.hostMode
  }

  function dockEdgeOverrideFor(spaceId?: string | null): InsightsDockEdge | null {
    return spaceId != null
      ? (slots.peek(spaceId)?.dockEdgeOverride ?? null)
      : slots.shown.dockEdgeOverride
  }

  function setHostMode(mode: InsightsHostMode, spaceId?: string | null): void {
    slotFor(spaceId).hostMode = mode
  }

  function setDockEdgeOverride(edge: InsightsDockEdge | null, spaceId?: string | null): void {
    slotFor(spaceId).dockEdgeOverride = edge
  }

  function onStandalonePanelOpened(spaceId?: string | null): void {
    slotFor(spaceId).hostMode = 'panel'
  }

  function onStandalonePanelClosed(spaceId?: string | null): void {
    const slot = slotFor(spaceId)
    // Never clobber 'docked' during a 'panel' -> 'docked' handoff.
    if (slot.hostMode === 'panel') {
      slot.hostMode = 'closed'
    }
  }

  function syncSession(
    sessionId: string | null,
    spaceId?: string | null,
    tabId?: string | null
  ): void {
    const slot = slotFor(spaceId)
    const normalizedTabId = tabId ?? null
    if (slot.lastSessionId === sessionId && slot.lastTabId === normalizedTabId) return
    slot.lastSessionId = sessionId
    slot.lastTabId = normalizedTabId
    slot.events = []
    slot.selectedEventId = null
  }

  function applyDefaultTabOnce(tab: InsightsTab): void {
    if (defaultTabApplied) return
    defaultTabApplied = true
    activeTab.value = tab
  }

  function toggleConsoleLevel(level: ConsoleLevel): void {
    const next = new Set(consoleHiddenLevels.value)
    if (next.has(level)) next.delete(level)
    else next.add(level)
    consoleHiddenLevels.value = next
  }

  function setNetworkStatusFilter(filter: NetworkStatusFilter): void {
    networkStatusFilter.value = filter
  }

  function setStorageType(type: StorageType): void {
    storageType.value = type
  }

  function setStorageSearch(query: string): void {
    storageSearch.value = query
  }

  function resetForSession(sessionId: string): void {
    slots.shown.lastSessionId = sessionId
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
    hostMode,
    dockEdgeOverride,
    consoleHiddenLevels,
    networkStatusFilter,
    storageType,
    storageSearch,
    consoleEvents,
    networkEvents,
    filteredEvents,
    consoleEventCount,
    networkEventCount,
    selectedEvent,
    hostModeFor,
    dockEdgeOverrideFor,
    setHostMode,
    setDockEdgeOverride,
    onStandalonePanelOpened,
    onStandalonePanelClosed,
    syncSession,
    applyDefaultTabOnce,
    toggleConsoleLevel,
    setNetworkStatusFilter,
    setStorageType,
    setStorageSearch,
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
