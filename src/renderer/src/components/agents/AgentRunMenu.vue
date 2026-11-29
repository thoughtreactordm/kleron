<template>
  <!-- D6: every per-run action lives here. Dimmed, never hidden. The trigger
       brightens with its row, so the row (or table row) carries `group`. -->
  <UDropdownMenu
    :items="menuItems"
    :content="{ align: 'end' }"
  >
    <UButton
      icon="i-lucide-ellipsis-vertical"
      size="xs"
      variant="ghost"
      color="neutral"
      aria-label="Run actions"
      class="shrink-0 -my-0.5 opacity-60 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 data-[state=open]:opacity-100"
    />
  </UDropdownMenu>

  <WorktreeDiscardDialog
    :open="discardDialogOpen"
    :branch-name="discardTarget?.branch ?? ''"
    @confirm="confirmDiscard"
    @cancel="cancelDiscard"
    @update:open="discardDialogOpen = $event"
  />
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import type { ConversationRunGroup } from '@shared/agents/run'
import { isActiveRunStatus } from '@shared/agents/run'
import { useWorktreesStore } from '@renderer/stores/worktrees'
import { useWorktreeActions } from '@renderer/composables/useWorktreeActions'
import { useLayoutStore } from '@renderer/stores/layout'
import { useAgentRunsStore } from '@renderer/stores/agentRuns'
import { useRunGroupWork } from '@renderer/composables/useRunGroupWork'
import WorktreeDiscardDialog from '@renderer/components/WorktreeDiscardDialog.vue'

const props = defineProps<{ group: ConversationRunGroup }>()

const layoutStore = useLayoutStore()
const agentRunsStore = useAgentRunsStore()
const { showBackgroundTasks, hasWork, isLoaded, expanded } = useRunGroupWork(
  () => props.group.conversationId
)

// The live worktree owning this conversation, if any. FAFO/main runs have none,
// so the menu has no worktree group; a merged/discarded worktree also resolves to undefined.
const worktreesStore = useWorktreesStore()
const worktree = computed(() => worktreesStore.byConversationId(props.group.conversationId)[0])

const {
  discardDialogOpen,
  discardTarget,
  previewWorktree,
  mergeWorktree,
  openDiscardDialog,
  confirmDiscard,
  cancelDiscard
} = useWorktreeActions()

// D6 order, each group only when it applies; UDropdownMenu draws the separators.
// Preview and Merge report their own failures, so their promises aren't awaited.
const menuItems = computed<DropdownMenuItem[][]>(() => {
  const first: DropdownMenuItem[] = [
    {
      label: 'Open chat',
      icon: 'i-lucide-message-square',
      onSelect: () => void layoutStore.showConversationPanel(props.group.conversationId)
    }
  ]
  // Offered until an expand proves the row has none; unloaded rows might.
  if (showBackgroundTasks.value && (hasWork.value || !isLoaded.value)) {
    first.push({
      label: expanded.value ? 'Collapse subagents' : 'Expand subagents',
      icon: expanded.value ? 'i-lucide-chevrons-down-up' : 'i-lucide-chevrons-up-down',
      onSelect: () => (expanded.value = !expanded.value)
    })
  }
  const groups: DropdownMenuItem[][] = [first]
  const wt = worktree.value
  if (wt) {
    const disabled = wt.status === 'discarding'
    groups.push([
      {
        label: 'Preview worktree',
        icon: 'i-lucide-play',
        disabled,
        onSelect: () => void previewWorktree(wt)
      },
      {
        label: 'Merge worktree',
        icon: 'i-lucide-git-merge',
        disabled,
        onSelect: () => void mergeWorktree(wt)
      },
      {
        label: 'Discard worktree…',
        icon: 'i-lucide-trash-2',
        color: 'error',
        disabled,
        onSelect: () => openDiscardDialog(wt)
      }
    ])
  }
  // A row is removable only once it's terminal — never while live. Removing
  // drops every run for the conversation; the chat is kept.
  if (!isActiveRunStatus(props.group.status)) {
    groups.push([
      {
        label: 'Remove from Agents',
        description: 'The chat is kept',
        icon: 'i-lucide-list-x',
        onSelect: () => agentRunsStore.deleteConversationRuns(props.group.conversationId)
      }
    ])
  }
  return groups
})
</script>
