import { ref, type Ref } from 'vue'
import { useWikiStore } from '@renderer/stores/wiki'
import { useLayoutStore } from '@renderer/stores/layout'
import { notifyError } from '@renderer/utils/notifyError'
import { useProsePanel } from './useProsePanel'
import { useWikiIndex } from './useWikiIndex'
import { atHub } from './hubState'
import { useHubSideChat } from './useHubSideChat'
import { useHubVault } from './useHubVault'
import type { WikiMode } from '@renderer/types/wiki'

/**
 * WikiPanel open/focus helper — the wiki counterpart of `useProsePanel`.
 * Routes `.kleron/` markdown into the browser-style WikiPanel, reusing a tab
 * already showing the path (see `useWikiStore.openTab`).
 */
export interface WikiOpenOptions {
  mode?: WikiMode
  /** A new tab in the target panel, never reusing one (Ctrl+click on a wikilink). */
  newTab?: boolean
  /** A new Wiki panel beside the current one (Shift+middle-click). */
  newPanel?: boolean
}

/**
 * Open `filePath` in a new Wiki panel beside the current one (Shift+middle-click). False when no
 * panel could be added (Dockview not ready, Wiki off).
 */
export function openWikiInNewPanel(
  filePath: string,
  opts?: { title?: string; mode?: WikiMode }
): boolean {
  const wikiStore = useWikiStore()
  const instanceId = useLayoutStore().addInstancePanel('wiki')
  if (!instanceId) return false
  const tabId = wikiStore.openInNewTab({ path: filePath, ...opts }, instanceId)
  wikiStore.setActive(tabId, instanceId)
  return true
}

/** A Back or Forward for the active panel, which asks about unsaved edits first and clears it. */
const historyRequest = ref<'back' | 'forward' | null>(null)

export function useWikiPanel(): {
  openWiki: (filePath: string, opts?: WikiOpenOptions) => void
  ensureVisible: () => void
  openDoc: (name: string, opts?: WikiOpenOptions) => void
  historyRequest: Ref<'back' | 'forward' | null>
} {
  const wikiStore = useWikiStore()
  const layout = useLayoutStore()
  const wikiIndex = useWikiIndex()
  const { openProse } = useProsePanel()

  function ensureVisible(): void {
    layout.ensureInstancePanel(wikiStore.activeInstanceId)
  }

  function openWiki(filePath: string, opts?: WikiOpenOptions): void {
    // Wiki turned off: the doc is still markdown, so show it there.
    if (!layout.isPanelAvailable('wiki')) {
      openProse(filePath).catch((error) =>
        notifyError({ title: `Couldn't open ${filePath}`, error, icon: 'i-tabler-file-x' })
      )
      return
    }
    // The added panel is already placed and focused.
    if (opts?.newPanel && openWikiInNewPanel(filePath, { mode: opts.mode })) return
    if (opts?.newTab) {
      wikiStore.openInNewTab({ path: filePath, mode: opts.mode })
    } else {
      wikiStore.openTab({ path: filePath, mode: opts?.mode })
    }
    ensureVisible()
  }

  /** Open a vault doc by its vault-relative name, even before the index lists it. */
  function openDoc(name: string, opts?: WikiOpenOptions): void {
    if (atHub.value && useHubVault().hasWiki(name)) {
      useHubSideChat().openVault({ tab: 'wiki', itemKind: 'wiki', itemId: name })
      return
    }
    openWiki(wikiIndex.pathForEntry({ name, title: name, kind: 'wiki' }), opts)
  }

  return { openWiki, ensureVisible, openDoc, historyRequest }
}
