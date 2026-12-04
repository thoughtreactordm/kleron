import { computed, onMounted, type ComputedRef } from 'vue'
import type { KanbanCard } from '@shared/kanban'
import { normalizeWikiKey } from '@shared/wiki'
import { groupSpecRefs, type SpecAnchorGroup } from '@shared/wikiAnchors'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useWikiIndex } from '@renderer/composables/useWikiIndex'
import { BLOCK_ID_ATTR } from '@renderer/utils/markdownBlockId'

export type SpecChipGroup = SpecAnchorGroup<KanbanCard>

export interface SpecChips {
  /** Anchors that resolve in the body, in body order. */
  found: SpecChipGroup[]
  /** Anchors cards cite that the body no longer has. */
  missing: SpecChipGroup[]
}

/**
 * The Wiki's section chips (spec-spec-to-ship K32): the board's cards whose
 * `specRef` points into the doc at `docPath`, grouped by anchor and resolved
 * against `body` (frontmatter excluded). Live with the kanban store, which
 * refreshes on `kanban:changed`.
 */
export function useSpecChips(docPath: () => string, body: () => string): ComputedRef<SpecChips> {
  const kanban = useKanbanStore()
  const wikiIndex = useWikiIndex()

  // The store loads with the Kanban panel; the Wiki may be open without it.
  onMounted(() => void kanban.ensureLoaded())

  const docName = computed(() => (docPath().split(/[\\/]/).pop() ?? '').replace(/\.md$/i, ''))

  return computed<SpecChips>(() => {
    const name = docName.value
    if (!name) return { found: [], missing: [] }
    const key = normalizeWikiKey(name)
    // Read so a refreshed index re-resolves the refs' doc targets.
    void wikiIndex.entries.value
    const isDoc = (doc: string): boolean => {
      const entry = wikiIndex.entryFor(doc)
      return entry ? entry.kind === 'wiki' && entry.name === name : normalizeWikiKey(doc) === key
    }
    return groupSpecRefs(kanban.allCards, isDoc, body())
  })
}

/**
 * The rendered element an anchor sits on in `v-html` wiki markdown: a decision
 * row's first cell, or the block the renderer stamped with the `^id`
 * (markdownBlockId.ts). Null when the renderer gave it no element of its own.
 */
export function findAnchorElement(
  root: HTMLElement,
  group: Pick<SpecChipGroup, 'kind' | 'id'>
): HTMLElement | null {
  if (group.kind === 'decision') {
    const wanted = group.id.trim().toLowerCase()
    for (const row of root.querySelectorAll('tr')) {
      const cell = row.querySelector<HTMLElement>('th, td')
      const text = cell ? ownText(cell).replace(/[*`]/g, '').trim().toLowerCase() : ''
      if (cell && text === wanted) return cell
    }
    return null
  }
  return root.querySelector<HTMLElement>(`[${BLOCK_ID_ATTR}="${CSS.escape(group.id)}"]`)
}

/**
 * A decision cell's text without the section chip mounted into it, which
 * follows the id and would hide it.
 */
function ownText(el: HTMLElement): string {
  let text = el.textContent ?? ''
  for (const chip of el.querySelectorAll('[data-spec-chip]')) {
    text = text.replace(chip.textContent ?? '', '')
  }
  return text
}
