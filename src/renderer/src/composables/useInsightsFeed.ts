// =============================================================================
// Phase X — WS-E — useInsightsFeed composable
// =============================================================================
// Subscribes to `preview:insights:*` push events from the preload bridge and
// routes them into `useInsightsFeedStore`. Manages CDP domain enable/disable
// lifecycle tied to the active preview session.
//
// Mount this composable ONCE in the InsightsStrip component. It auto-disposes
// subscriptions via `onScopeDispose`.
//
// Reference: WS-E — Insights Strip §IPC wiring
// =============================================================================

import { watch, onScopeDispose, type Ref } from 'vue'
import { useInsightsFeedStore } from '@renderer/stores/insightsFeed'
import type { InsightBatchItem } from '@shared/preview/insights'

export function useInsightsFeed(activeSessionId: Ref<string | null>): void {
  const store = useInsightsFeedStore()

  const api = window.kleron?.preview
  if (!api) return

  // -- Push-event subscriptions (always active while mounted) ----------------
  // Main coalesces events and updates into one ordered batch; apply in order so
  // each update lands after the event it patches.
  const unsubBatch = api.onInsightBatch((items: InsightBatchItem[]) => {
    for (const item of items) {
      if (item.kind === 'event') store.ingest(item.event)
      else store.update(item.update.id, item.update.patch)
    }
  })

  // -- CDP domain enable/disable lifecycle -----------------------------------
  // Enable insights CDP domains when a session becomes active; disable when
  // the session changes or the component unmounts.
  let enabledSessionId: string | null = null

  async function enableForSession(sessionId: string | null): Promise<void> {
    // Disable the previous session's domains
    if (enabledSessionId && enabledSessionId !== sessionId) {
      try {
        await api!.insightsDisable(enabledSessionId)
      } catch {
        // Session may already be gone — safe to ignore
      }
      enabledSessionId = null
    }

    if (!sessionId) return

    // Reset the feed for the new session
    store.resetForSession(sessionId)

    try {
      await api!.insightsEnable(sessionId)
      enabledSessionId = sessionId
    } catch (err) {
      console.error('[useInsightsFeed] Failed to enable insights for session:', sessionId, err)
    }
  }

  watch(
    activeSessionId,
    (id) => {
      void enableForSession(id)
    },
    { immediate: true }
  )

  // -- Cleanup ---------------------------------------------------------------
  onScopeDispose(() => {
    unsubBatch()
    if (enabledSessionId) {
      api.insightsDisable(enabledSessionId).catch(() => {})
      enabledSessionId = null
    }
  })
}
