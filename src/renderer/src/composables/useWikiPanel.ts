import { useWikiStore } from '@renderer/stores/wiki'
import { dockviewApi } from '@renderer/stores/layout'
import type { WikiMode } from '@renderer/types/wiki'

/**
 * WikiPanel open/focus helper — the wiki counterpart of `useMarkdownPanel`.
 * Routes `.kleron/` markdown into the browser-style WikiPanel, reusing a tab
 * already showing the path (see `useWikiStore.openTab`).
 */
export function useWikiPanel(): {
  openWiki: (filePath: string, opts?: { mode?: WikiMode; newTab?: boolean }) => void
  ensureVisible: () => void
} {
  const wikiStore = useWikiStore()

  function ensureVisible(): void {
    const api = dockviewApi.value
    if (!api) return
    const panel = api.getPanel('wiki')
    if (panel) {
      panel.api.setActive()
    } else {
      api.addPanel({
        id: 'wiki',
        component: 'wikiPanel',
        title: 'Wiki',
        tabComponent: 'panelTab',
        position: { direction: 'right', referencePanel: 'chat' }
      })
    }
  }

  function openWiki(filePath: string, opts?: { mode?: WikiMode; newTab?: boolean }): void {
    if (opts?.newTab) {
      wikiStore.openInNewTab({ path: filePath, mode: opts.mode })
    } else {
      wikiStore.openTab({ path: filePath, mode: opts?.mode })
    }
    ensureVisible()
  }

  return { openWiki, ensureVisible }
}
