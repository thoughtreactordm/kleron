import { computed, type ComputedRef, type Ref } from 'vue'
import { useCodeStore } from '@renderer/stores/code'
import { useEditorPanel } from './useEditorPanel'
import { isMediaPath } from './useMediaPanel'
import {
  useProjectFileItems,
  useRecentDiskFiles,
  type RecentEntry,
  type RecentGroup
} from './useRecentDiskFiles'
import { runExplorerCommand } from './useExplorerState'
import type { ScopeDeckAction } from './useScopeDeck'
import { parseArtifactPath } from '@shared/artifacts'
import type { OpenIntent } from '@renderer/utils/auxOpen'

/** Text the Editor can open at all: media and artifacts have panels of their own. */
function isEditorFile(path: string): boolean {
  return !isMediaPath(path) && !parseArtifactPath(path)
}

/**
 * Worth offering from the disk listing. Prose and artifacts have panels of their
 * own and would crowd out the code in a docs-heavy repo; media is not text at
 * all. The opened list needs no such filter — reaching it means the file was
 * already in an editor tab.
 */
function isCodeFile(path: string): boolean {
  if (path.split('.').pop()?.toLowerCase() === 'md') return false
  return isEditorFile(path)
}

/**
 * What the Editor's empty state and Scope Deck offer: recent files, a search
 * over every text file in the project, and New File. `instanceId` is the editor
 * a pick should fill. Disk listings run only while the deck is open, except
 * that an empty state's recents (`listRecentsWhileClosed`) are always on show.
 */
export function useEditorDeckSource(
  instanceId: () => string | undefined,
  deckOpen: () => boolean,
  opts: { listRecentsWhileClosed?: boolean } = {}
): {
  groups: ComputedRef<RecentGroup<string>[]>
  items: Ref<RecentEntry<string>[]>
  loading: ComputedRef<boolean>
  actions: ScopeDeckAction[]
  open: (path: string, intent?: OpenIntent) => Promise<void>
} {
  const codeStore = useCodeStore()
  const editorPanel = useEditorPanel()

  const {
    groups,
    loading: recentsLoading,
    drop
  } = useRecentDiskFiles({
    opened: () => codeStore.recents,
    include: isCodeFile,
    tag: 'editor:recents',
    active: opts.listRecentsWhileClosed ? undefined : deckOpen
  })

  /** A pick (or middle-click) fills this editor; Shift+middle-click a new one (Q5). */
  async function open(path: string, intent?: OpenIntent): Promise<void> {
    // The click may not have marked this panel active yet, and `openFile` resolves
    // its target from the active instance — so the file would land in whichever
    // editor the user last touched rather than the one they picked from.
    const id = instanceId()
    if (id) codeStore.setActiveInstance(id)
    // `openFile` reports its own failure and resolves false rather than throwing.
    const opened = await editorPanel.openFile(path, {
      pin: true,
      focus: true,
      newPanel: intent?.newPanel
    })
    if (!opened) {
      // Deleted, renamed, or moved out from under the list — drop it rather than
      // leaving a row that does nothing when clicked.
      codeStore.forgetRecent(path)
      drop(path)
    }
  }

  const actions: ScopeDeckAction[] = [
    {
      id: 'new-file',
      label: 'New file…',
      icon: 'i-tabler-file-plus',
      onSelect: () => runExplorerCommand('new-file')
    }
  ]

  const { items, loading: itemsLoading } = useProjectFileItems(isEditorFile, deckOpen)
  const loading = computed(() => itemsLoading.value || recentsLoading.value)

  return { groups, items, loading, actions, open }
}
