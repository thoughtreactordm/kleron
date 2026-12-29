// Backed by `useBrowserReviewTrayStore`, so Accessibility findings get live deduplication, In Tray
// badges and structured dispatch.

import { computed, toValue, type ComputedRef, type MaybeRefOrGetter } from 'vue'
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
  clearItems: () => void
  a11yFindingToReviewDraft: typeof a11yFindingToReviewDraft
} {
  const resolveSpaceId = (): string | null | undefined =>
    spaceId === undefined ? undefined : toValue(spaceId)

  const items = computed<readonly BrowserReviewTrayDraft[]>(() => {
    const store = useBrowserReviewTrayStore()
    return store
      .itemsFor(resolveSpaceId())
      .filter((i): i is BrowserAnnotationDomNodesItem => i.kind === 'dom-nodes')
      .map(domItemToDraft)
  })

  function addItem(draft: BrowserReviewTrayDraft): boolean {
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
    return useBrowserReviewTrayStore().hasItem(id, resolveSpaceId())
  }

  function clearItems(): void {
    useBrowserReviewTrayStore().clear(resolveSpaceId())
  }

  return {
    items,
    addItem,
    hasItem,
    clearItems,
    a11yFindingToReviewDraft
  }
}
