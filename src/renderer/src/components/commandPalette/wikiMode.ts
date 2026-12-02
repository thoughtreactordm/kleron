import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { useWikiIndex } from '@renderer/composables/useWikiIndex'
import type { WikiDoc, WikiSearchResult } from '@shared/wiki'
import { getRecents, pushRecent } from './recents'
import type { AsyncPaletteMode, PaletteContext, PaletteGroup } from './types'

/** `?` — wiki docs, full-text searched in the main process. */
export function useWikiMode(ctx: PaletteContext): AsyncPaletteMode {
  const { openWiki } = useWikiPanel()
  const wikiIndex = useWikiIndex()

  function open(name: string): void {
    pushRecent(ctx.projectPath(), 'wiki', name)
    ctx.close({ handOffFocus: true })
    // wikiSearch/recents carry the vault-relative name; resolve it to the
    // absolute on-disk path the wiki panel opens (same as WikiSearchPopover).
    const entry = wikiIndex.entryFor(name)
    const path = entry ? wikiIndex.pathForEntry(entry) : null
    if (!path) return
    if (ctx.isPopout) {
      ctx.dispatchToMain({ kind: 'wiki', path })
      return
    }
    openWiki(path)
  }

  async function search(query: string): Promise<PaletteGroup[]> {
    if (!query) {
      const recents = getRecents(ctx.projectPath(), 'wiki')
      if (recents.length) {
        return [
          {
            id: 'recent-wiki',
            label: 'Recent',
            ignoreFilter: true,
            items: recents.map((name) => ({
              id: `recent-wiki-${name}`,
              label: name.split('/').pop()?.replace(/\.md$/, '') ?? name,
              suffix: name.split('/').slice(-2, -1)[0] ?? '',
              icon: 'i-lucide-file-text',
              onSelect: () => open(name)
            }))
          }
        ]
      }
      // No recents yet — fall back to the most-recently-updated docs so the
      // mode isn't blank on entry (mirrors kanban/artifact).
      let docs: WikiDoc[]
      try {
        docs = await window.api.wikiList()
      } catch {
        // No wiki (or unreadable vault): an empty scope says it, nothing to report.
        return []
      }
      if (!docs.length) return []
      const top = [...docs].sort((a, b) => (a.updated < b.updated ? 1 : -1)).slice(0, 20)
      return [
        {
          id: 'wiki-all',
          label: 'Wiki',
          ignoreFilter: true,
          items: top.map((d) => ({
            id: `wiki-${d.name}`,
            label: d.title || d.name,
            suffix: d.name.split('/').slice(-2, -1)[0] ?? '',
            icon: 'i-lucide-file-text',
            onSelect: () => open(d.name)
          }))
        }
      ]
    }
    const results: WikiSearchResult[] = await window.api.wikiSearch(query)
    if (!results.length) return []
    return [
      {
        id: 'wiki-results',
        label: 'Wiki',
        ignoreFilter: true,
        items: results.map((r) => ({
          id: `wiki-${r.name}`,
          label: r.title || r.name,
          suffix: r.excerpt || r.name,
          icon: 'i-lucide-file-text',
          onSelect: () => open(r.name)
        }))
      }
    ]
  }

  return { search }
}
