<template>
  <RecentFilesEmptyState
    icon="i-lucide-code-2"
    :title="groups.length > 0 ? 'Pick up where you left off' : 'Open a file to start editing'"
    :description="
      groups.length > 0
        ? 'Open a recent file below, or find one with the palette.'
        : 'Pick a file from the explorer, or find one with the palette.'
    "
    :groups="groups"
    wide
    @open="onOpen"
  >
    <template #primary>
      <UButton
        icon="i-lucide-search"
        label="Find file…"
        color="primary"
        @click="paletteStore.open('file')"
      />
    </template>
  </RecentFilesEmptyState>
</template>

<script setup lang="ts">
import { useCodeStore } from '@renderer/stores/code'
import { useCommandPaletteStore } from '@renderer/stores/commandPalette'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import { isMediaPath } from '@renderer/composables/useMediaPanel'
import { useRecentDiskFiles } from '@renderer/composables/useRecentDiskFiles'
import { parseArtifactPath } from '@shared/artifacts'
import RecentFilesEmptyState from '@renderer/components/panels/_shared/RecentFilesEmptyState.vue'

const props = defineProps<{
  /** Editor instance the click should fill — the panel showing this state. */
  instanceId?: string
}>()

const codeStore = useCodeStore()
const paletteStore = useCommandPaletteStore()
const editorPanel = useEditorPanel()

/**
 * Worth offering from the disk listing. Prose and artifacts have panels of their
 * own and would crowd out the code in a docs-heavy repo; media is not text at
 * all. The opened list needs no such filter — reaching it means the file was
 * already in an editor tab.
 */
function isCodeFile(path: string): boolean {
  if (path.split('.').pop()?.toLowerCase() === 'md') return false
  if (isMediaPath(path)) return false
  if (parseArtifactPath(path)) return false
  return true
}

const { groups, drop } = useRecentDiskFiles({
  opened: () => codeStore.recents,
  include: isCodeFile,
  tag: 'editor:empty-state'
})

async function onOpen(path: string): Promise<void> {
  // The click may not have marked this panel active yet, and `openFile` resolves
  // its target from the active instance — so the file would land in whichever
  // editor the user last touched rather than the empty one they clicked in.
  if (props.instanceId) codeStore.setActiveInstance(props.instanceId)
  // `openFile` reports its own failure and resolves false rather than throwing.
  const opened = await editorPanel.openFile(path, { pin: true, focus: true })
  if (!opened) {
    // Deleted, renamed, or moved out from under the list — drop it rather than
    // leaving a row that does nothing when clicked.
    codeStore.forgetRecent(path)
    drop(path)
  }
}
</script>
