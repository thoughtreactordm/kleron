import { computed, onMounted, type ComputedRef } from 'vue'
import type { KanbanCard } from '@shared/kanban'
import { normalizeWikiKey } from '@shared/wiki'
import { groupSpecRefs, type SpecAnchorGroup } from '@shared/wikiAnchors'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useWikiIndex } from '@renderer/composables/useWikiIndex'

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
 * row's first cell, or the heading, paragraph, list item or cell whose text
 * ends in `^id`. Null when the renderer gave it no element of its own.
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
  // The last match is the innermost one: a list item's text includes its
  // nested items', and descendants follow their ancestors in document order.
  const marker = new RegExp(`(?:^|\\s)\\^${group.id}$`)
  let hit: HTMLElement | null = null
  for (const el of root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6, p, li, td, th')) {
    if (marker.test(ownText(el).trim())) hit = el
  }
  return hit
}

/**
 * An element's text without the section chips mounted into it, which follow
 * the anchor and would hide its trailing `^id` (or a decision cell's id).
 */
function ownText(el: HTMLElement): string {
  let text = el.textContent ?? ''
  for (const chip of el.querySelectorAll('[data-spec-chip]')) {
    text = text.replace(chip.textContent ?? '', '')
  }
  return text
}
