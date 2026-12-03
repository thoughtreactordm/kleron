import { shallowRef } from 'vue'
import { parseSpecRef, type WikiAnchorRef } from '@shared/wikiAnchors'
import { useWikiStore } from '@renderer/stores/wiki'
import { useLayoutStore } from '@renderer/stores/layout'
import { notifyError } from '@renderer/utils/notifyError'
import { useProsePanel } from './useProsePanel'
import { useWikiIndex } from './useWikiIndex'
import type { WikiMode } from '@renderer/types/wiki'

/**
 * The anchor a reader should scroll to once `path` renders (a card's specRef
 * link). The reader showing `path` consumes it; see WikiReadView.
 */
export const pendingWikiAnchor = shallowRef<{
  path: string
  anchor: Pick<WikiAnchorRef, 'kind' | 'id'>
} | null>(null)

/**
 * WikiPanel open/focus helper — the wiki counterpart of `useProsePanel`.
 * Routes `.kleron/` markdown into the browser-style WikiPanel, reusing a tab
 * already showing the path (see `useWikiStore.openTab`).
 */
export function useWikiPanel(): {
  openWiki: (filePath: string, opts?: { mode?: WikiMode; newTab?: boolean }) => void
  ensureVisible: () => void
  openDoc: (name: string) => void
  openSpecRef: (ref: string) => void
} {
  const wikiStore = useWikiStore()
  const layout = useLayoutStore()
  const wikiIndex = useWikiIndex()
  const { openProse } = useProsePanel()

  function ensureVisible(): void {
    layout.ensurePanel('wiki')
  }

  function openWiki(filePath: string, opts?: { mode?: WikiMode; newTab?: boolean }): void {
    // Wiki turned off (WS24-2): the doc is still markdown, so show it there.
    if (!layout.isPanelAvailable('wiki')) {
      openProse(filePath).catch((error) =>
        notifyError({ title: `Couldn't open ${filePath}`, error, icon: 'i-lucide-file-x' })
      )
      return
    }
    if (opts?.newTab) {
      wikiStore.openInNewTab({ path: filePath, mode: opts.mode })
    } else {
      wikiStore.openTab({ path: filePath, mode: opts?.mode })
    }
    ensureVisible()
  }

  /** Open a vault doc by its vault-relative name, even before the index lists it. */
  function openDoc(name: string): void {
    openWiki(wikiIndex.pathForEntry({ name, title: name, kind: 'wiki' }))
  }

  /**
   * Open the doc a card's `specRef` cites, in read mode, scrolled to the
   * anchor (K5). Read mode because the section chips and anchors render there.
   */
  function openSpecRef(ref: string): void {
    const parsed = parseSpecRef(ref)
    if (!parsed) {
      notifyError({
        title: `Couldn't open ${ref}`,
        description: 'A spec link looks like doc#H21 or doc#^block-id. Edit the card to fix it.'
      })
      return
    }
    const entry = wikiIndex.entryFor(parsed.doc)
    const path = wikiIndex.pathForEntry(
      entry ?? { name: parsed.doc, title: parsed.doc, kind: 'wiki' }
    )
    pendingWikiAnchor.value = { path, anchor: { kind: parsed.kind, id: parsed.id } }
    openWiki(path, { mode: 'read' })
  }

  return { openWiki, ensureVisible, openDoc, openSpecRef }
}
