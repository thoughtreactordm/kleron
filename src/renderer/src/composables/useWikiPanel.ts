import { useWikiStore } from '@renderer/stores/wiki'
import { useLayoutStore } from '@renderer/stores/layout'
import { notifyError } from '@renderer/utils/notifyError'
import { useProsePanel } from './useProsePanel'
import type { WikiMode } from '@renderer/types/wiki'

/**
 * WikiPanel open/focus helper — the wiki counterpart of `useProsePanel`.
 * Routes `.kleron/` markdown into the browser-style WikiPanel, reusing a tab
 * already showing the path (see `useWikiStore.openTab`).
 */
export function useWikiPanel(): {
  openWiki: (filePath: string, opts?: { mode?: WikiMode; newTab?: boolean }) => void
  ensureVisible: () => void
} {
  const wikiStore = useWikiStore()
  const layout = useLayoutStore()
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

  return { openWiki, ensureVisible }
}
