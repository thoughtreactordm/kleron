// =============================================================================
// Phase X — WS-E — useInsightsFeed composable (ref-counted for BR2)
// =============================================================================
// Subscribes to `preview:insights:*` push events from the preload bridge and
// routes them into `useInsightsFeedStore`. Manages CDP domain enable/disable
// lifecycle tied to the active preview session.
//
// Ref-counted with a zero-delay release grace timer so swapping Insights
// between docked inside Browser and standalone panel mode (or flipping dock
// edge bottom <-> right) on the same session never disables CDP, never
// duplicates batch listeners, and never wipes the feed.
// =============================================================================

import { watch, onScopeDispose, type Ref } from 'vue'
import { useInsightsFeedStore } from '@renderer/stores/insightsFeed'
import type { InsightBatchItem } from '@shared/preview/insights'
import { swallowTransient } from '@shared/errorStrategy'

let batchListenerRefs = 0
let unsubBatchListener: (() => void) | null = null
let pendingBatchUnsubTimer: ReturnType<typeof setTimeout> | null = null

const sessionRefCounts = new Map<string, number>()
const activeSessionIds = new Set<string>()
const pendingDisableTimers = new Map<string, ReturnType<typeof setTimeout>>()

function getPreviewApi(): NonNullable<Window['kleron']>['preview'] | undefined {
  return window.kleron?.preview
}

function acquireBatchListener(): void {
  if (pendingBatchUnsubTimer !== null) {
    clearTimeout(pendingBatchUnsubTimer)
    pendingBatchUnsubTimer = null
  }
  batchListenerRefs += 1
  if (unsubBatchListener) return
  const api = getPreviewApi()
  if (!api) return
  unsubBatchListener = api.onInsightBatch((items: InsightBatchItem[]) => {
    useInsightsFeedStore().applyBatch(items)
  })
}

function releaseBatchListener(): void {
  batchListenerRefs = Math.max(0, batchListenerRefs - 1)
  if (batchListenerRefs > 0) return
  if (pendingBatchUnsubTimer !== null) clearTimeout(pendingBatchUnsubTimer)
  pendingBatchUnsubTimer = setTimeout(() => {
    pendingBatchUnsubTimer = null
    if (batchListenerRefs > 0) return
    unsubBatchListener?.()
    unsubBatchListener = null
  }, 0)
}

function acquireSession(sessionId: string, spaceId?: string | null, tabId?: string | null): void {
  const pendingTimer = pendingDisableTimers.get(sessionId)
  if (pendingTimer !== undefined) {
    clearTimeout(pendingTimer)
    pendingDisableTimers.delete(sessionId)
  }

  const nextCount = (sessionRefCounts.get(sessionId) ?? 0) + 1
  sessionRefCounts.set(sessionId, nextCount)

  if (activeSessionIds.has(sessionId)) {
    useInsightsFeedStore().syncSession(sessionId, spaceId, tabId)
    return
  }

  const api = getPreviewApi()
  if (!api) return

  useInsightsFeedStore().syncSession(sessionId, spaceId, tabId)
  activeSessionIds.add(sessionId)

  void api.insightsEnable(sessionId).catch((err) => {
    activeSessionIds.delete(sessionId)
    console.error('[useInsightsFeed] Failed to enable insights for session:', sessionId, err)
  })
}

function releaseSession(sessionId: string): void {
  const current = sessionRefCounts.get(sessionId) ?? 0
  if (current <= 1) {
    sessionRefCounts.delete(sessionId)
    if (pendingDisableTimers.has(sessionId)) {
      clearTimeout(pendingDisableTimers.get(sessionId)!)
    }
    const timer = setTimeout(() => {
      pendingDisableTimers.delete(sessionId)
      if (sessionRefCounts.has(sessionId)) return
      if (!activeSessionIds.delete(sessionId)) return
      const api = getPreviewApi()
      if (!api) return
      api.insightsDisable(sessionId).catch(swallowTransient(undefined, 'insights disable'))
    }, 0)
    pendingDisableTimers.set(sessionId, timer)
  } else {
    sessionRefCounts.set(sessionId, current - 1)
  }
}

export function resetInsightsFeedManagerForTests(): void {
  if (pendingBatchUnsubTimer !== null) {
    clearTimeout(pendingBatchUnsubTimer)
    pendingBatchUnsubTimer = null
  }
  unsubBatchListener?.()
  unsubBatchListener = null
  batchListenerRefs = 0

  for (const timer of pendingDisableTimers.values()) {
    clearTimeout(timer)
  }
  pendingDisableTimers.clear()
  sessionRefCounts.clear()
  activeSessionIds.clear()
}

export function useInsightsFeed(
  activeSessionId: Ref<string | null>,
  spaceId?: string | null,
  activeTabId?: Ref<string | null>
): void {
  if (!getPreviewApi()) return

  acquireBatchListener()

  let boundSessionId: string | null = null

  watch(
    activeSessionId,
    (id) => {
      if (id === boundSessionId) return
      if (boundSessionId) {
        releaseSession(boundSessionId)
        boundSessionId = null
      }
      if (id) {
        boundSessionId = id
        acquireSession(id, spaceId, activeTabId?.value ?? null)
      }
    },
    { immediate: true }
  )

  if (activeTabId) {
    watch(activeTabId, (tabId) => {
      if (!activeSessionId.value) return
      useInsightsFeedStore().syncSession(activeSessionId.value, spaceId, tabId ?? null)
    })
  }

  onScopeDispose(() => {
    if (boundSessionId) {
      releaseSession(boundSessionId)
      boundSessionId = null
    }
    releaseBatchListener()
  })
}
