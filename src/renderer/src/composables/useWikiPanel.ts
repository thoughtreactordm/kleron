import { useWikiStore } from '@renderer/stores/wiki'
import { useLayoutStore } from '@renderer/stores/layout'
import { notifyError } from '@renderer/utils/notifyError'
import { useProsePanel } from './useProsePanel'
import { useWikiIndex } from './useWikiIndex'
import type { WikiMode } from '@renderer/types/wiki'

/**
 * WikiPanel open/focus helper — the wiki counterpart of `useProsePanel`.
 * Routes `.kleron/` markdown into the browser-style WikiPanel, reusing a tab
 * already showing the path (see `useWikiStore.openTab`).
 */
export function useWikiPanel(): {
  openWiki: (filePath: string, opts?: { mode?: WikiMode; newTab?: boolean }) => void
  ensureVisible: () => void
  openDoc: (name: string) => void
} {
  const wikiStore = useWikiStore()
  const layout = useLayoutStore()
  const wikiIndex = useWikiIndex()
  const { openProse } = useProsePanel()

  function ensureVisible(): void {
    layout.ensureInstancePanel(wikiStore.activeInstanceId)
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

  return { openWiki, ensureVisible, openDoc }
}
