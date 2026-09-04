<template>
  <div>
    <PickerSectionLabel>Worktrees</PickerSectionLabel>
    <div
      v-if="worktrees.length === 0"
      class="px-3 py-1 text-xs text-muted"
    >
      No worktrees.
    </div>
    <button
      v-for="wt in worktrees"
      :key="wt.id"
      type="button"
      class="flex items-center gap-2 w-full px-3 py-1.5 text-sm text-left hover:bg-elevated cursor-pointer"
      :disabled="busy"
      @click="onSelectWorktree(wt)"
    >
      <UIcon
        name="i-lucide-git-fork"
        class="size-4 shrink-0"
        :class="wt.path === activePath ? 'text-primary' : 'text-muted'"
      />
      <span class="truncate">{{ wt.branch }}</span>
      <UBadge
        v-if="cardLabelFor(wt.id)"
        :label="cardLabelFor(wt.id)"
        color="neutral"
        variant="soft"
        size="sm"
        class="shrink-0"
      />
    </button>
    <UTooltip
      text="Named worktree creation lands in a later workspace update"
      :content="{ side: 'right' }"
    >
      <button
        type="button"
        disabled
        class="flex items-center gap-2 w-full px-3 py-1.5 text-sm text-left text-dimmed cursor-not-allowed"
      >
        <UIcon
          name="i-lucide-plus"
          class="size-4 shrink-0"
        />
        Create named worktree…
      </button>
    </UTooltip>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { useWorktreesStore } from '@renderer/stores/worktrees'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useKanbanStore } from '@renderer/stores/kanban'
import PickerSectionLabel from '../PickerSectionLabel.vue'
import type { WorktreeInfo } from '@renderer/types/worktree'
import type { TaskWorktreeBinding } from '@shared/kanban'

/**
 * Worktree switcher shared by the top-bar Project Picker and the Git panel's
 * mini-picker. Selecting a worktree makes it the active repo *in place* (WS19-13)
 * — the Git panel, Explorer and branch display re-point to it, but it is never
 * added to `folders` and the workspace file is untouched, so it reverts in one
 * click. Both controls read the same global active-repo state. Emits `close` so
 * the host can dismiss its popover.
 */
const props = defineProps<{
  /** Host popover open state; a fresh open refreshes card bindings. */
  active?: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
}>()

const worktreesStore = useWorktreesStore()
const workspaceStore = useWorkspaceStore()
const kanbanStore = useKanbanStore()
const toast = useToast()

const worktrees = computed<WorktreeInfo[]>(() => worktreesStore.activeWorktrees)
const activePath = computed(() => workspaceStore.activeRepoPath)

const busy = ref(false)

// Bound-card labels: join the worktree list against task bindings and resolve
// each bound card's workstream tag (falling back to a truncated title).
const bindings = ref<TaskWorktreeBinding[]>([])

async function refreshBindings(): Promise<void> {
  try {
    bindings.value = await window.api.taskListBindings()
  } catch {
    bindings.value = []
  }
}

function cardLabelFor(worktreeId: string): string | undefined {
  const binding = bindings.value.find((b) => b.worktreeId === worktreeId)
  if (!binding) return undefined
  const card = kanbanStore.allCards.find((c) => c.taskId === binding.taskId)
  if (!card) return undefined
  return card.workstreamId ?? (card.title.length > 24 ? `${card.title.slice(0, 24)}…` : card.title)
}

async function onSelectWorktree(wt: WorktreeInfo): Promise<void> {
  if (wt.path === activePath.value) {
    emit('close')
    return
  }
  const owner = workspaceStore.folderForPath(wt.path)
  if (!owner) {
    toast.add({
      title: 'Cannot switch',
      description: 'That worktree does not belong to any folder in this workspace.',
      color: 'warning',
      icon: 'i-lucide-folder-x'
    })
    return
  }
  busy.value = true
  try {
    await workspaceStore.setActiveRepo({
      kind: 'worktree',
      folderId: owner.id,
      path: wt.path,
      branch: wt.branch
    })
    emit('close')
  } finally {
    busy.value = false
  }
}

watch(
  () => props.active,
  (open) => {
    if (open) void refreshBindings()
  }
)

let unsubBindings: (() => void) | null = null
onMounted(() => {
  void refreshBindings()
  unsubBindings = window.api.onTaskBindingsChanged(() => void refreshBindings())
})
onUnmounted(() => {
  unsubBindings?.()
})
</script>
