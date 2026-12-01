<template>
  <UPopover
    :open="isProjectPickerOpen"
    :content="{ align: 'start', sideOffset: 4 }"
    :ui="{ content: 'w-[min(24rem,calc(100vw-2rem))] p-0 overflow-hidden' }"
    @update:open="isProjectPickerOpen = $event"
  >
    <!-- Trigger: [◧] workspace │ ⑂ branch ● ▾ -->
    <button
      type="button"
      class="flex items-center gap-1.5 rounded px-2 py-1 text-xs text-muted hover:bg-elevated hover:text-default transition-colors cursor-pointer max-w-[480px]"
      :aria-label="triggerLabel"
    >
      <UIcon
        name="i-lucide-columns-2"
        class="size-3.5 shrink-0 text-primary"
      />
      <span class="truncate font-medium text-default">{{ workspaceName }}</span>
      <UBadge
        v-if="activeFolderName && activeFolderName !== workspaceName"
        :label="activeFolderName"
        color="secondary"
        variant="subtle"
        size="sm"
        class="shrink-0 max-w-[160px]"
      />
      <template v-if="branchLabel">
        <span class="text-dimmed shrink-0">│</span>
        <UIcon
          name="i-lucide-git-branch"
          class="size-3.5 shrink-0"
        />
        <span class="truncate">{{ branchLabel }}</span>
        <span
          v-if="isDirty"
          class="text-warning shrink-0"
          aria-hidden="true"
          >●</span
        >
      </template>
      <UIcon
        name="i-lucide-chevron-down"
        class="size-3.5 shrink-0"
      />
    </button>

    <template #content>
      <RepoSwitcher
        workspace
        @close="isProjectPickerOpen = false"
      />
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { useGitStore } from '@renderer/stores/git'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useProjectPicker } from '@renderer/composables/useProjectPicker'
import { useDetachedHeadSha } from '@renderer/composables/useDetachedHeadSha'
import RepoSwitcher from './picker/RepoSwitcher.vue'

const appStore = useAppStore()
const gitStore = useGitStore()
const workspaceStore = useWorkspaceStore()
const { isProjectPickerOpen } = useProjectPicker()

const branch = computed(() => gitStore.branch)
const isDirty = computed(() => gitStore.isDirty)

// Trigger label: the workspace name (the sole folder's name when single-root),
// falling back to the open project's name.
const workspaceName = computed(
  () => workspaceStore.name ?? appStore.currentProject?.name ?? 'No Folder'
)

// The folder the Picker currently targets (the active repo). Shown as a badge
// beside the workspace name so a multi-folder workspace makes clear which folder
// is active — the one the Preview/terminal/git operate on. For a worktree it's
// the owning folder; single-root hides it (it equals the workspace name).
const activeFolderName = computed<string | null>(() => {
  const ws = workspaceStore.workspace
  if (!ws) return null
  const ar = ws.activeRepo
  if (ar.kind === 'worktree') return workspaceStore.folderForPath(ar.path)?.name ?? null
  return ws.folders.find((f) => f.id === ar.folderId)?.name ?? null
})

// Detached HEAD reads as `HEAD` off git; show the short SHA instead. A non-git
// folder has no branch at all — the trigger then renders the name with no divider.
const detachedSha = useDetachedHeadSha(() => branch.value)
const branchLabel = computed<string | null>(() => {
  if (!branch.value) return null
  if (branch.value === 'HEAD') return detachedSha.value ?? 'detached'
  return branch.value
})

// Starts with the visible text (name, folder badge, branch) so voice control
// users can say what they see; the dirty dot is spelled out after it.
const triggerLabel = computed(() => {
  const parts = [workspaceName.value]
  if (activeFolderName.value && activeFolderName.value !== workspaceName.value)
    parts.push(activeFolderName.value)
  if (branchLabel.value) parts.push(branchLabel.value)
  const dirty = branchLabel.value && isDirty.value ? ', uncommitted changes' : ''
  return `${parts.join(' ')}${dirty} — project picker`
})
</script>
