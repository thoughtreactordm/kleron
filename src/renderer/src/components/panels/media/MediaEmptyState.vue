<template>
  <RecentFilesEmptyState
    icon="i-lucide-image"
    :title="groups.length > 0 ? 'Pick up where you left off' : 'No media open'"
    :description="
      groups.length > 0
        ? 'Open recent media below, or drop a file in from the Explorer.'
        : 'Drop an image, audio, or video file here from the Explorer, or click one there.'
    "
    :groups="groups"
    wide
    @open="onOpen"
  />
</template>

<script setup lang="ts">
import { isMediaPath, openMediaIn, useMediaRecents } from '@renderer/composables/useMediaPanel'
import { useRecentDiskFiles } from '@renderer/composables/useRecentDiskFiles'
import RecentFilesEmptyState from '../_shared/RecentFilesEmptyState.vue'

const props = defineProps<{
  /** Media instance the click should fill — the panel showing this state. */
  instanceId: string
}>()

const recents = useMediaRecents()

const { groups, drop } = useRecentDiskFiles({
  opened: () => recents.value,
  include: isMediaPath,
  tag: 'media:empty-state'
})

async function onOpen(path: string): Promise<void> {
  // Deleted, renamed, or moved out from under the list — openMediaIn forgets
  // it from recents; drop it from the disk listing too.
  const ok = await openMediaIn(props.instanceId, path, { forgetOnError: true })
  if (!ok) drop(path)
}
</script>
