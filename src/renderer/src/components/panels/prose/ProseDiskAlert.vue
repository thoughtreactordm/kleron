<template>
  <UAlert
    v-if="tab.conflict !== null"
    color="warning"
    variant="subtle"
    icon="i-lucide-file-diff"
    orientation="horizontal"
    title="Changed on disk"
    description="This doc was edited outside Prose while you had unsaved changes. Autosave is paused until you pick a version."
    :actions="[
      { label: 'Keep mine', color: 'warning', size: 'xs', onClick: keepMine },
      {
        label: 'Take theirs',
        color: 'warning',
        variant: 'outline',
        size: 'xs',
        onClick: takeTheirs
      },
      { label: 'Compare', color: 'neutral', variant: 'ghost', size: 'xs', onClick: compare }
    ]"
    class="rounded-none shrink-0"
  />
  <UAlert
    v-else-if="tab.orphaned"
    color="error"
    variant="subtle"
    icon="i-lucide-file-x"
    orientation="horizontal"
    title="Deleted on disk"
    description="The file is gone. Restore writes this tab back to it; Close discards the tab."
    :actions="[
      { label: 'Restore', color: 'error', size: 'xs', onClick: keepMine },
      {
        label: 'Close',
        color: 'error',
        variant: 'outline',
        size: 'xs',
        onClick: () => proseStore.closeTab(tab.id)
      }
    ]"
    class="rounded-none shrink-0"
  />
</template>

<script setup lang="ts">
import { useProseStore } from '@renderer/stores/prose'
import { useProseFiles } from '@renderer/composables/useProseFiles'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import { notifyError } from '@renderer/utils/notifyError'
import type { ProseTab } from '@renderer/types'

const props = defineProps<{ tab: ProseTab }>()

const proseStore = useProseStore()
const { saveDoc } = useProseFiles()

/** Keep mine and Restore: write the tab over whatever is on disk. */
async function keepMine(): Promise<void> {
  try {
    await saveDoc(props.tab.id, { force: true })
  } catch (err) {
    notifyError({
      title: `Couldn't save ${props.tab.filename}`,
      description: `${err instanceof Error ? err.message : 'Unknown error'}. If its folder is gone too, use Save to… to pick a new place.`
    })
  }
}

function takeTheirs(): void {
  if (props.tab.conflict !== null) proseStore.reloadTab(props.tab.id, props.tab.conflict)
}

/** Disk on the left, the tab on the right. Read-only: the choice is made here. */
function compare(): void {
  if (props.tab.conflict === null) return
  useEditorPanel().openDiff(props.tab.filepath, props.tab.conflict, props.tab.content, {
    applyPath: null
  })
}
</script>
