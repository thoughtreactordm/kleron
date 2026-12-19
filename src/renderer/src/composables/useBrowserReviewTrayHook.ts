// =============================================================================
// Browser Review Tray Handoff Hook (WS66-3 → WS66-4 seam)
// =============================================================================
// Holds queued Review Tray annotation drafts until the WS66-4 Review Tray
// registers its handler via `registerBrowserReviewTrayHandler()`. Any items
// added beforehand are retained locally (and drained upon registration) so
// Accessibility findings can be added to the Review Tray today without
// coupling to WS66-4 internals.
// =============================================================================

import { computed, ref, type ComputedRef } from 'vue'
import type { A11yFinding, A11yImpact, A11ySourceBinding } from '@shared/preview/insights'

export interface BrowserReviewTrayDraft {
  id: string
  kind: 'dom-nodes'
  selector: string
  rect?: { x: number; y: number; width: number; height: number }
  htmlSnippet: string
  sourceBinding?: A11ySourceBinding
  note: string
  pageUrl?: string
  a11y?: {
    ruleId: string
    impact: A11yImpact
    summary: string
    helpUrl?: string
  }
  createdAt: number
}

export type BrowserReviewTrayHandler = (draft: BrowserReviewTrayDraft) => void

const queuedItems = ref<BrowserReviewTrayDraft[]>([])
let externalHandler: BrowserReviewTrayHandler | null = null

export function registerBrowserReviewTrayHandler(handler: BrowserReviewTrayHandler | null): void {
  externalHandler = handler
  if (handler && queuedItems.value.length > 0) {
    const toDrain = [...queuedItems.value]
    queuedItems.value = []
    for (const draft of toDrain) {
      handler(draft)
    }
  }
}

export function a11yFindingToReviewDraft(
  finding: A11yFinding,
  pageUrl?: string | null
): BrowserReviewTrayDraft {
  const details = [
    `[${finding.impact.toUpperCase()}] ${finding.ruleId}: ${finding.summary}`,
    finding.failureSummary ?? ''
  ]
    .filter(Boolean)
    .join('\n')

  return {
    id: `a11y:${finding.ruleId}:${finding.selector}`,
    kind: 'dom-nodes',
    selector: finding.selector,
    ...(finding.rect ? { rect: { ...finding.rect } } : {}),
    htmlSnippet: finding.snippet,
    ...(finding.sourceBinding ? { sourceBinding: { ...finding.sourceBinding } } : {}),
    note: details,
    ...(pageUrl ? { pageUrl } : {}),
    a11y: {
      ruleId: finding.ruleId,
      impact: finding.impact,
      summary: finding.summary,
      ...(finding.helpUrl ? { helpUrl: finding.helpUrl } : {})
    },
    createdAt: Date.now()
  }
}

export function useBrowserReviewTrayHook(): {
  items: ComputedRef<readonly BrowserReviewTrayDraft[]>
  addItem: (draft: BrowserReviewTrayDraft) => boolean
  hasItem: (id: string) => boolean
  removeItem: (id: string) => void
  clearItems: () => void
  a11yFindingToReviewDraft: typeof a11yFindingToReviewDraft
} {
  const items = computed<readonly BrowserReviewTrayDraft[]>(() => queuedItems.value)
  function addItem(draft: BrowserReviewTrayDraft): boolean {
    if (externalHandler) {
      externalHandler(draft)
      return true
    }
    if (queuedItems.value.some((i) => i.id === draft.id)) return false
    queuedItems.value = [...queuedItems.value, draft]
    return true
  }

  function hasItem(id: string): boolean {
    return queuedItems.value.some((i) => i.id === id)
  }

  function removeItem(id: string): void {
    queuedItems.value = queuedItems.value.filter((i) => i.id !== id)
  }

  function clearItems(): void {
    queuedItems.value = []
  }

  return {
    items,
    addItem,
    hasItem,
    removeItem,
    clearItems,
    a11yFindingToReviewDraft
  }
}
