import { computed, type ComputedRef, type Ref } from 'vue'
import { isMediaPath, openMediaIn, useMediaRecents } from './useMediaPanel'
import {
  useProjectFileItems,
  useRecentDiskFiles,
  type RecentEntry,
  type RecentGroup
} from './useRecentDiskFiles'

/**
 * What the Media panel's empty state and Scope Deck offer: recent media and a
 * search over every image, audio and video file in the project. Media has no
 * "new". `instanceId` is the panel a pick fills. Disk listings run only while
 * the deck is open, except that an empty state's recents
 * (`listRecentsWhileClosed`) are always on show.
 */
export function useMediaDeckSource(
  instanceId: () => string,
  deckOpen: () => boolean,
  opts: { listRecentsWhileClosed?: boolean } = {}
): {
  groups: ComputedRef<RecentGroup<string>[]>
  items: Ref<RecentEntry<string>[]>
  loading: ComputedRef<boolean>
  open: (path: string) => Promise<void>
} {
  const recents = useMediaRecents()

  const {
    groups,
    loading: recentsLoading,
    drop
  } = useRecentDiskFiles({
    opened: () => recents.value,
    include: isMediaPath,
    tag: 'media:recents',
    active: opts.listRecentsWhileClosed ? undefined : deckOpen
  })

  const { items, loading: itemsLoading } = useProjectFileItems(isMediaPath, deckOpen)
  const loading = computed(() => itemsLoading.value || recentsLoading.value)

  async function open(path: string): Promise<void> {
    // Deleted, renamed, or moved out from under the list — openMediaIn forgets
    // it from recents; drop it from the disk listing too.
    const ok = await openMediaIn(instanceId(), path, { forgetOnError: true })
    if (!ok) drop(path)
  }

  return { groups, items, loading, open }
}
