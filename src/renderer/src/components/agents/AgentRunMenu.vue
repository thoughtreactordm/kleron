<template>
  <!-- D6: every per-run action lives here. Dimmed, never hidden. The trigger
       brightens with its row, so the row (or table row) carries `group`. -->
  <UDropdownMenu
    :items="menuItems"
    :content="{ align: 'end', onCloseAutoFocus: handleCloseAutoFocus }"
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
import { useChatStore } from '@renderer/stores/chat'
import { useRunGroupWork } from '@renderer/composables/useRunGroupWork'
import { DEFAULT_CHAT_GROUP_ICON } from '@renderer/utils/chatGroupPresentation'
import { notifyError } from '@renderer/utils/notifyError'
import WorktreeDiscardDialog from '@renderer/components/WorktreeDiscardDialog.vue'

const props = defineProps<{ group: ConversationRunGroup }>()
const emit = defineEmits<{ rename: [] }>()

// Keep Reka's menu close from stealing focus back to the trigger while inline
// rename is focusing its input.
let suppressCloseAutoFocus = false
function handleCloseAutoFocus(e: Event): void {
  if (!suppressCloseAutoFocus) return
  suppressCloseAutoFocus = false
  e.preventDefault()
}

const layoutStore = useLayoutStore()
const agentRunsStore = useAgentRunsStore()
const chatStore = useChatStore()
const { showBackgroundTasks, hasWork, isLoaded, expanded } = useRunGroupWork(
  () => props.group.conversationId
)

const currentGroupId = computed(
  () => chatStore.conversations.find((c) => c.id === props.group.conversationId)?.groupId ?? null
)

async function openChat(): Promise<void> {
  const gid = currentGroupId.value
  if (gid && chatStore.chatGroups.some((g) => g.id === gid)) {
    try {
      await layoutStore.openConversationInGroup(props.group.conversationId, gid)
    } catch (e) {
      notifyError({ title: "Couldn't open chat", error: e })
    }
    return
  }
  await layoutStore.showConversationPanel(props.group.conversationId)
}

async function moveToGroup(groupId: string | null): Promise<void> {
  try {
    await chatStore.setConversationGroup(props.group.conversationId, groupId)
  } catch (e) {
    notifyError({ title: "Couldn't move chat to group", error: e })
  }
}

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
      onSelect: () => void openChat()
    },
    {
      label: 'Rename',
      icon: 'i-lucide-pencil',
      onSelect: () => {
        suppressCloseAutoFocus = true
        emit('rename')
      }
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
  const moveTargets: DropdownMenuItem[] = chatStore.chatGroups
    .filter((g) => g.id !== currentGroupId.value)
    .map((g) => ({
      label: g.iconKind === 'emoji' ? `${g.iconValue} ${g.name}` : g.name,
      icon: g.iconKind === 'lucide' ? g.iconValue || DEFAULT_CHAT_GROUP_ICON : undefined,
      onSelect: () => void moveToGroup(g.id)
    }))
  if (currentGroupId.value !== null) {
    moveTargets.push({
      label: 'Ungrouped',
      icon: 'i-lucide-folder-minus',
      onSelect: () => void moveToGroup(null)
    })
  }
  if (moveTargets.length > 0) {
    groups.push([
      {
        label: 'Move to group',
        icon: 'i-lucide-folder-input',
        children: moveTargets
      }
    ])
  }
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

defineExpose({ menuItems, handleCloseAutoFocus })
</script>
