import { ref, watch, type Ref } from 'vue'
import { anchorTitle, parseSpecRef } from '@shared/wikiAnchors'
import { useWikiIndex } from './useWikiIndex'

/** A card's cited section as the read view shows it. */
export interface SpecSection {
  found: boolean
  /** The section title, or the raw ref when it no longer resolves. */
  title: string
}

/**
 * Resolve a card's `specRef` to its section title (K5), live with the wiki:
 * the index mirror refreshes on `wiki:changed`, which re-resolves it. Null
 * while there is no ref (or before the first resolve).
 */
export function useSpecSection(specRef: () => string | undefined): Ref<SpecSection | null> {
  const wikiIndex = useWikiIndex()
  const section = ref<SpecSection | null>(null)
  let seq = 0

  async function resolve(): Promise<void> {
    const cited = specRef()
    const id = ++seq
    const parsed = cited ? parseSpecRef(cited) : null
    if (!cited || !parsed) {
      section.value = cited ? { found: false, title: cited } : null
      return
    }
    try {
      const hit = await window.api.wikiResolveAnchor(cited)
      if (id !== seq) return
      section.value = hit.found
        ? { found: true, title: anchorTitle(parsed.kind, parsed.id, hit.excerpt) }
        : { found: false, title: cited }
    } catch (error) {
      // The title is decoration: show the raw ref, which still opens the doc.
      console.warn('[kanban] spec section lookup failed', { error })
      if (id === seq) section.value = { found: false, title: cited }
    }
  }

  watch([specRef, () => wikiIndex.entries.value], () => void resolve(), { immediate: true })
  return section
}
