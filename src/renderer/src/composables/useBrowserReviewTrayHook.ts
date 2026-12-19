// =============================================================================
// Browser Review Tray Handoff Hook (WS66-3 → WS66-4 unified seam)
// =============================================================================
// Backed directly by `useBrowserReviewTrayStore` when no custom handler is
// registered, so Accessibility findings appear inside the Review Tray with
// live deduplication, "In Tray" badges, and full structured dispatch. If a
// caller explicitly registers an external handler (e.g. unit tests), the
// legacy queue + drain path stays supported.
// =============================================================================

import { computed, ref, toValue, type ComputedRef, type MaybeRefOrGetter } from 'vue'
import type { A11yFinding, A11yImpact, A11ySourceBinding } from '@shared/preview/insights'
import type {
  BrowserAnnotationDomNode,
  BrowserAnnotationDomNodesItem
} from '@shared/preview/annotations'
import { useBrowserReviewTrayStore } from '@renderer/stores/browserReviewTray'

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

export function a11yDraftId(finding: Pick<A11yFinding, 'ruleId' | 'selector'>): string {
  return `a11y:${finding.ruleId}:${finding.selector}`
}

function inferTagFromSelector(selector: string): string {
  const segment = selector.split('>>>').pop()?.split('>').pop()?.trim() ?? ''
  const match = /^[a-zA-Z][a-zA-Z0-9-]*/.exec(segment)
  return match ? match[0].toLowerCase() : 'element'
}

export function draftToDomNode(draft: BrowserReviewTrayDraft): BrowserAnnotationDomNode {
  return {
    selector: draft.selector,
    tag: inferTagFromSelector(draft.selector),
    rect: draft.rect
      ? {
          x: draft.rect.x,
          y: draft.rect.y,
          w: draft.rect.width,
          h: draft.rect.height
        }
      : { x: 0, y: 0, w: 0, h: 0 },
    htmlSnippet: draft.htmlSnippet,
    ...(draft.sourceBinding ? { sourceBinding: { ...draft.sourceBinding } } : {})
  }
}

function domItemToDraft(item: BrowserAnnotationDomNodesItem): BrowserReviewTrayDraft {
  const firstNode = item.nodes[0]
  return {
    id: item.id,
    kind: 'dom-nodes',
    selector: firstNode?.selector ?? '',
    ...(firstNode
      ? {
          rect: {
            x: firstNode.rect.x,
            y: firstNode.rect.y,
            width: firstNode.rect.w,
            height: firstNode.rect.h
          }
        }
      : {}),
    htmlSnippet: firstNode?.htmlSnippet ?? '',
    ...(firstNode?.sourceBinding ? { sourceBinding: { ...firstNode.sourceBinding } } : {}),
    note: item.note,
    ...(item.pageUrl ? { pageUrl: item.pageUrl } : {}),
    ...(item.a11y ? { a11y: { ...item.a11y } } : {}),
    createdAt: item.createdAt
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
    id: a11yDraftId(finding),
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

export function useBrowserReviewTrayHook(spaceId?: MaybeRefOrGetter<string | null | undefined>): {
  items: ComputedRef<readonly BrowserReviewTrayDraft[]>
  addItem: (draft: BrowserReviewTrayDraft) => boolean
  hasItem: (id: string) => boolean
  removeItem: (id: string) => void
  clearItems: () => void
  a11yFindingToReviewDraft: typeof a11yFindingToReviewDraft
} {
  const resolveSpaceId = (): string | null | undefined =>
    spaceId === undefined ? undefined : toValue(spaceId)

  const items = computed<readonly BrowserReviewTrayDraft[]>(() => {
    if (externalHandler) return queuedItems.value
    const store = useBrowserReviewTrayStore()
    return store
      .itemsFor(resolveSpaceId())
      .filter((i): i is BrowserAnnotationDomNodesItem => i.kind === 'dom-nodes')
      .map(domItemToDraft)
  })

  function addItem(draft: BrowserReviewTrayDraft): boolean {
    if (externalHandler) {
      externalHandler(draft)
      return true
    }
    const store = useBrowserReviewTrayStore()
    const res = store.addDomNode(draftToDomNode(draft), {
      id: draft.id,
      note: draft.note,
      pageUrl: draft.pageUrl,
      a11y: draft.a11y,
      createdAt: draft.createdAt,
      spaceId: resolveSpaceId()
    })
    return res.added
  }

  function hasItem(id: string): boolean {
    if (externalHandler) return queuedItems.value.some((i) => i.id === id)
    return useBrowserReviewTrayStore().hasItem(id, resolveSpaceId())
  }

  function removeItem(id: string): void {
    if (externalHandler) {
      queuedItems.value = queuedItems.value.filter((i) => i.id !== id)
      return
    }
    useBrowserReviewTrayStore().removeItem(id, resolveSpaceId())
  }

  function clearItems(): void {
    if (externalHandler) {
      queuedItems.value = []
      return
    }
    useBrowserReviewTrayStore().clear(resolveSpaceId())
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
