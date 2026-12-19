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
  A11yAuditResult,
  A11yCategory,
  A11yFinding,
  A11yImpact,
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

export interface A11yTabState {
  result: A11yAuditResult | null
  running: boolean
  error: string | null
  selectedFindingId: string | null
}

const DEFAULT_TAB_KEY = '__default__'

function tabStateKey(tabId?: string | null): string {
  return tabId || DEFAULT_TAB_KEY
}

function emptyA11yTabState(): A11yTabState {
  return {
    result: null,
    running: false,
    error: null,
    selectedFindingId: null
  }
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

export type InsightsTab = 'console' | 'network' | 'storage' | 'a11y'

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
    lastTabId: null as string | null,
    a11yByTab: {} as Record<string, A11yTabState>
  }))
  const a11yRunSeqs = new WeakMap<InsightsSpaceSlot, Map<string, number>>()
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
  const a11yHiddenImpacts = ref<Set<A11yImpact>>(new Set())
  const a11yCategoryFilter = ref<A11yCategory | 'all'>('all')
  const a11ySearch = ref('')
  const a11yAutoAudit = ref(false)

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

  // ── Accessibility audit state (BR5) ───────────────────────────────────────
  const a11yState = computed<A11yTabState>(() => {
    const key = tabStateKey(slots.shown.lastTabId)
    return slots.shown.a11yByTab[key] ?? emptyA11yTabState()
  })
  const a11yResult = computed<A11yAuditResult | null>(() => a11yState.value.result)
  const a11yFindings = computed<A11yFinding[]>(() => a11yResult.value?.findings ?? [])
  const a11yFindingCount = computed<number>(() => a11yFindings.value.length)
  const a11yRunning = computed<boolean>(() => a11yState.value.running)
  const a11yError = computed<string | null>(() => a11yState.value.error)
  const a11yFilteredFindings = computed<A11yFinding[]>(() => {
    const query = a11ySearch.value.trim().toLowerCase()
    const hidden = a11yHiddenImpacts.value
    const category = a11yCategoryFilter.value
    return a11yFindings.value.filter((f) => {
      if (hidden.has(f.impact)) return false
      if (category !== 'all' && f.category !== category) return false
      if (!query) return true
      const haystack = [
        f.ruleId,
        f.summary,
        f.failureSummary ?? '',
        f.selector,
        f.category,
        f.sourceBinding ? `${f.sourceBinding.file}:${f.sourceBinding.line}` : ''
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(query)
    })
  })
  const a11ySelectedFinding = computed<A11yFinding | null>(() => {
    const id = a11yState.value.selectedFindingId
    if (!id) return null
    return a11yFindings.value.find((f) => f.id === id) ?? null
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
    a11yByTab: Record<string, A11yTabState>
  }

  function ensureA11yTabState(slot: InsightsSpaceSlot, tabId?: string | null): A11yTabState {
    const key = tabStateKey(tabId)
    if (!slot.a11yByTab[key]) {
      slot.a11yByTab[key] = emptyA11yTabState()
    }
    return slot.a11yByTab[key]
  }

  function bumpA11yRunSeq(slot: InsightsSpaceSlot, key: string): number {
    let byTab = a11yRunSeqs.get(slot)
    if (!byTab) {
      byTab = new Map()
      a11yRunSeqs.set(slot, byTab)
    }
    const next = (byTab.get(key) ?? 0) + 1
    byTab.set(key, next)
    return next
  }

  function currentA11yRunSeq(slot: InsightsSpaceSlot, key: string): number {
    return a11yRunSeqs.get(slot)?.get(key) ?? 0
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
    const sessionChanged = slot.lastSessionId !== sessionId
    if (!sessionChanged && slot.lastTabId === normalizedTabId) return
    slot.lastSessionId = sessionId
    slot.lastTabId = normalizedTabId
    slot.events = []
    slot.selectedEventId = null
    // Clear cached a11y audits only when the session changes; tab switches keep per-tab audits.
    if (sessionChanged) {
      slot.a11yByTab = {}
      a11yRunSeqs.delete(slot)
    }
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

  async function runA11yAudit(
    sessionId: string,
    tabId: string | null,
    spaceId?: string | null
  ): Promise<A11yAuditResult | null> {
    const slot = slotFor(spaceId)
    const key = tabStateKey(tabId)
    const state = ensureA11yTabState(slot, tabId)
    const seq = bumpA11yRunSeq(slot, key)
    state.running = true
    state.error = null
    try {
      const api = window.kleron?.preview
      if (!api?.runA11yAudit) {
        throw new Error('Accessibility audit bridge is unavailable.')
      }
      const result = await api.runA11yAudit(sessionId)
      if (currentA11yRunSeq(slot, key) !== seq) return null
      const latest = ensureA11yTabState(slot, tabId)
      latest.result = result
      latest.running = false
      latest.error = null
      if (
        latest.selectedFindingId &&
        !result.findings.some((f) => f.id === latest.selectedFindingId)
      ) {
        latest.selectedFindingId = null
      }
      return result
    } catch (err) {
      if (currentA11yRunSeq(slot, key) !== seq) return null
      const latest = ensureA11yTabState(slot, tabId)
      latest.running = false
      latest.error = err instanceof Error ? err.message : String(err)
      return null
    }
  }

  function selectA11yFinding(id: string | null): void {
    const state = ensureA11yTabState(slots.shown, slots.shown.lastTabId)
    state.selectedFindingId = id === null || state.selectedFindingId === id ? null : id
  }

  function toggleA11yImpact(impact: A11yImpact): void {
    const next = new Set(a11yHiddenImpacts.value)
    if (next.has(impact)) next.delete(impact)
    else next.add(impact)
    a11yHiddenImpacts.value = next
  }

  function setA11yCategoryFilter(category: A11yCategory | 'all'): void {
    a11yCategoryFilter.value = category
  }

  function setA11ySearch(query: string): void {
    a11ySearch.value = query
  }

  function resetA11yFilters(): void {
    a11yHiddenImpacts.value = new Set()
    a11yCategoryFilter.value = 'all'
    a11ySearch.value = ''
  }

  function clearA11yResults(tabId?: string | null): void {
    const key = tabStateKey(tabId !== undefined ? tabId : slots.shown.lastTabId)
    bumpA11yRunSeq(slots.shown, key)
    slots.shown.a11yByTab[key] = emptyA11yTabState()
  }

  function setA11yAutoAudit(enabled: boolean): void {
    a11yAutoAudit.value = enabled
  }

  function resetForSession(sessionId: string): void {
    slots.shown.lastSessionId = sessionId
    events.value = []
    selectedEventId.value = null
    slots.shown.a11yByTab = {}
    a11yRunSeqs.delete(slots.shown)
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
    if (activeTab.value === 'a11y') {
      clearA11yResults()
      return
    }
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
    a11yHiddenImpacts,
    a11yCategoryFilter,
    a11ySearch,
    a11yAutoAudit,
    consoleEvents,
    networkEvents,
    filteredEvents,
    consoleEventCount,
    networkEventCount,
    selectedEvent,
    a11yState,
    a11yResult,
    a11yFindings,
    a11yFilteredFindings,
    a11yFindingCount,
    a11yRunning,
    a11yError,
    a11ySelectedFinding,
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
    runA11yAudit,
    selectA11yFinding,
    toggleA11yImpact,
    setA11yCategoryFilter,
    setA11ySearch,
    resetA11yFilters,
    clearA11yResults,
    setA11yAutoAudit,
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
