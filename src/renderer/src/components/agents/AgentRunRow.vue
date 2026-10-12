<template>
  <div
    class="group rounded-md px-2 py-1.5 flex flex-col gap-1 transition-colors hover:bg-elevated/60 focus-within:bg-elevated/60"
  >
    <!-- D7: the title area is the row's one click target and focuses the chat.
         The action menu is its sibling, never a descendant, so the row holds no
         nested interactive elements. -->
    <div class="flex items-start gap-1">
      <button
        type="button"
        class="flex-1 min-w-0 flex flex-col gap-0.5 rounded-sm text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        @click="focusConversation"
      >
        <!-- Line 1: icon · title · attention pill · status dot · trailing meta -->
        <span class="w-full flex items-center gap-2 min-w-0">
          <UIcon
            :name="group.agentIcon || 'i-lucide-bot'"
            class="size-4 shrink-0 text-muted"
          />
          <span class="flex-1 min-w-0 type-item-title text-highlighted truncate">
            {{ group.title }}
          </span>
          <!-- WS20-3: this conversation is cold-loading from the DB -->
          <UTooltip
            v-if="isHydrating || isDiscarding"
            :text="isDiscarding ? 'Discarding worktree' : 'Loading conversation'"
          >
            <UIcon
              name="i-lucide-loader-circle"
              class="size-3.5 shrink-0 animate-spin text-muted"
            />
          </UTooltip>
          <!-- D5: only states that need attention earn a text pill. -->
          <UBadge
            v-if="attention"
            :label="attention.label"
            :icon="attention.icon"
            :color="attention.color"
            variant="subtle"
            size="sm"
            class="shrink-0"
          />
          <!-- D5: role=img folds the label into the button's accessible name, so
               the status is announced at every width without a separate tab stop. -->
          <UTooltip :text="statusLabel">
            <span
              role="img"
              :aria-label="`Status: ${statusLabel}`"
              class="size-1.5 rounded-full shrink-0"
              :class="statusDotClass"
            />
          </UTooltip>
          <UTooltip
            v-if="!isLive && lastActivity"
            :text="lastActivityExact"
          >
            <span class="shrink-0 text-xs text-dimmed tabular-nums">{{ lastActivity }}</span>
          </UTooltip>
        </span>

        <!-- Line 2 (Needs input and Running only): model · duration · cost · branch.
             The model truncates first, then the branch. -->
        <span
          v-if="isLive"
          class="w-full flex items-center gap-2 pl-6 text-xs text-muted min-w-0"
        >
          <UTooltip
            v-if="primaryModel"
            :text="group.models.join(', ')"
            :disabled="extraModels === 0"
          >
            <span class="min-w-0 shrink-999 truncate font-mono text-dimmed">
              {{ primaryModel }}<template v-if="extraModels"> +{{ extraModels }}</template>
            </span>
          </UTooltip>
          <span class="shrink-0 tabular-nums">{{ duration }}</span>
          <UTooltip
            v-if="group.costUsd > 0"
            :text="`Session cost ${exactCost}`"
          >
            <span class="shrink-0 tabular-nums">{{ compactCost }}</span>
          </UTooltip>
          <span
            v-if="group.branch"
            class="min-w-0 flex items-center gap-1"
          >
            <UIcon
              name="i-lucide-git-branch"
              class="size-3.5 shrink-0"
            />
            <span class="truncate font-mono">{{ group.branch }}</span>
          </span>
        </span>
      </button>

      <!-- D6: every per-run action lives here. Dimmed, never hidden. -->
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
    </div>

    <!-- Line 3 (D10): subagents and background tasks fold into one summary chip.
         Live rows show it while they have work; any row can open it from the
         menu. Expanded, it lists them one level deep with no surrounding box. -->
    <UCollapsible
      v-if="showSummary"
      v-model:open="expanded"
      class="pl-5"
    >
      <UButton
        color="neutral"
        variant="ghost"
        size="xs"
        :icon="expanded ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
        :label="summaryLabel"
        class="px-0.5 py-0.5 text-muted tabular-nums"
      />

      <template #content>
        <div class="flex flex-col gap-0.5 pt-0.5 pl-5">
          <!-- D11: a history row's subagents load from SQLite on first expand. -->
          <div
            v-if="isLoadingWork && !hasWork"
            class="flex items-center gap-1.5 px-0.5 py-1 text-xs text-muted"
          >
            <UIcon
              name="i-lucide-loader-circle"
              class="size-3.5 shrink-0 animate-spin"
            />
            <span>Loading subagents</span>
          </div>
          <span
            v-else-if="!hasWork"
            class="px-0.5 py-1 text-xs text-dimmed"
          >
            No subagents
          </span>
          <!-- Background tasks: in-flight out-of-band work (a run_in_background
               Bash, say). Present only while the CLI runs them. -->
          <div
            v-for="task in backgroundTasks"
            :key="task.id"
            class="flex items-center gap-1.5 px-0.5 py-1 text-xs text-muted min-w-0"
          >
            <UIcon
              :name="backgroundTaskIcon(task.taskType)"
              class="size-3.5 shrink-0 text-dimmed"
            />
            <span class="truncate">{{ task.label }}</span>
          </div>
          <SubagentRow
            v-for="task in subagents"
            :key="task.id"
            :task="task"
            :model="subagentModel(task)"
            :now="now"
            @open="openSubagentModal(task.id)"
          />
        </div>
      </template>
    </UCollapsible>

    <WorktreeDiscardDialog
      :open="discardDialogOpen"
      :branch-name="discardTarget?.branch ?? ''"
      @confirm="confirmDiscard"
      @cancel="cancelDiscard"
      @update:open="discardDialogOpen = $event"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { BadgeProps, DropdownMenuItem } from '@nuxt/ui'
import type { ConversationRunGroup } from '@shared/agents/run'
import { isActiveRunStatus } from '@shared/agents/run'
import { formatCost, formatCostCompact, formatDuration } from './runFormat'
import { RUN_STATUS_LABELS, statusDotClass as dotClassFor } from './runStatusStyle'
import { timeAgo } from '@renderer/utils/timeAgo'
import { useWorktreesStore } from '@renderer/stores/worktrees'
import { useWorktreeActions } from '@renderer/composables/useWorktreeActions'
import { useLayoutStore } from '@renderer/stores/layout'
import { useChatStore } from '@renderer/stores/chat'
import { useAgentRunsStore } from '@renderer/stores/agentRuns'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import type { BackgroundTask } from '@shared/streamEvents'
import { useSettingsStore } from '@renderer/stores/settings'
import { backgroundTaskIcon } from '@renderer/utils/backgroundTaskIcon'
import { notifyError } from '@renderer/utils/notifyError'
import { displayableModel, useSharedNowWhile } from '@renderer/composables/useSubagentStatus'
import WorktreeDiscardDialog from '@renderer/components/WorktreeDiscardDialog.vue'
import SubagentRow from './SubagentRow.vue'

const props = defineProps<{
  group: ConversationRunGroup
  /** A slow panel-wide clock (epoch ms) that keeps the relative time fresh. */
  relativeNow: number
}>()

const emit = defineEmits<{
  'open-subagent': [payload: { conversationId: string; taskId: string }]
}>()

/** `inherit` and unresolved server enums defer to the conversation's current model. */
function subagentModel(task: BackgroundTask): string | undefined {
  return displayableModel(task.subagent?.model) ?? props.group.models[0]
}

// The title button focuses its conversation in chat — focus only; never starts
// or stops a stream (D-PANEL).
const layoutStore = useLayoutStore()
function focusConversation(): void {
  layoutStore.openConversationPanel(props.group.conversationId)
}

// Background-attention: this conversation has a pending permission or question.
// Surfaced here (an existing global surface) so a background request can be
// found and focused without a second notification center (WS17-5).
const chatStore = useChatStore()
const needsInput = computed(() =>
  chatStore.conversationsNeedingInput.includes(props.group.conversationId)
)

// WS20-3: this conversation's cold DB hydrate is in flight (per-row projection).
const isHydrating = computed(() => chatStore.isHydratingFor(props.group.conversationId))

// Needs input and Running rows get the second line; Idle and History stay one line.
const isLive = computed(() => needsInput.value || props.group.status === 'running')

// Remove the whole row (every run for the conversation); the chat is kept.
const agentRunsStore = useAgentRunsStore()
function removeRuns(): void {
  agentRunsStore.deleteConversationRuns(props.group.conversationId)
}

// The live worktree owning this conversation, if any. FAFO/main runs have none,
// so the menu has no worktree group; a merged/discarded worktree also resolves to undefined.
const worktreesStore = useWorktreesStore()
const worktree = computed(() => worktreesStore.byConversationId(props.group.conversationId)[0])
const isDiscarding = computed(() => worktree.value?.status === 'discarding')

// In-flight background tasks for this conversation (live-only, unpersisted).
const backgroundTasksStore = useBackgroundTasksStore()
const settingsStore = useSettingsStore()
const showBackgroundTasks = computed(
  () => settingsStore.get('agents.showBackgroundTasks') as boolean
)

// This conversation's subagents, running and finished, oldest first.
const subagents = computed(() => backgroundTasksStore.subagentsFor(props.group.conversationId))

// Subagents are listed in their own section, so keep them out of Background tasks.
const subagentIds = computed(() => new Set(subagents.value.map((t) => t.id)))
const backgroundTasks = computed(() =>
  backgroundTasksStore
    .tasksFor(props.group.conversationId)
    .filter((t) => !subagentIds.value.has(t.id))
)

const runningSubagents = computed(
  () => subagents.value.filter((t) => t.status === 'running').length
)
const hasRunningSubagent = computed(() => runningSubagents.value > 0)
const hasWork = computed(() => subagents.value.length > 0 || backgroundTasks.value.length > 0)
// Work still in flight; a turn can park on it, leaving the row Idle meanwhile.
const hasLiveWork = computed(() => backgroundTasks.value.length > 0 || hasRunningSubagent.value)

// Rows with live work start expanded and everything else collapsed, until the
// user toggles it (from the chip or the menu).
const expandedOverride = ref<boolean>()
const expanded = computed({
  get: () => expandedOverride.value ?? hasLiveWork.value,
  set: (open: boolean) => (expandedOverride.value = open)
})

// D14: `agents.showBackgroundTasks` gates the whole summary. Line 3 appears on
// live rows that have work, and on any row the user expanded.
const showSummary = computed(
  () =>
    showBackgroundTasks.value &&
    (expanded.value || (hasWork.value && (isLive.value || hasLiveWork.value)))
)

// "2 running · 5 subagents". With nothing loaded yet (a history row before its
// first expand) it reads just "Subagents".
const summaryLabel = computed(() => {
  const running = backgroundTasks.value.length + runningSubagents.value
  const total = subagents.value.length
  const parts: string[] = []
  if (running) parts.push(`${running} running`)
  if (total) parts.push(`${total} ${total === 1 ? 'subagent' : 'subagents'}`)
  return parts.join(' · ') || 'Subagents'
})

// D11: the chat store evicts idle conversations' subagents to bound memory, and
// rows never reload them on mount. Expanding a row loads them from SQLite once
// (hydrateConversation is a no-op for a conversation that's already loaded).
const isLoadingWork = ref(false)
const workLoaded = ref(false)
watch(
  expanded,
  async (open) => {
    if (!open || workLoaded.value || isLoadingWork.value) return
    isLoadingWork.value = true
    const ok = await backgroundTasksStore.hydrateConversation(props.group.conversationId)
    isLoadingWork.value = false
    if (ok) {
      workLoaded.value = true
      return
    }
    expanded.value = false
    notifyError({
      title: "Couldn't load subagents",
      description: "Reading this chat's subagent history failed. Try again.",
      actions: [
        { label: 'Retry', icon: 'i-lucide-rotate-cw', onClick: () => (expanded.value = true) }
      ]
    })
  },
  { immediate: true }
)

function toggleSubagents(): void {
  expanded.value = !expanded.value
}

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
    { label: 'Open chat', icon: 'i-lucide-message-square', onSelect: focusConversation }
  ]
  // Offered until an expand proves the row has none; unloaded rows might.
  if (showBackgroundTasks.value && (hasWork.value || !workLoaded.value)) {
    first.push({
      label: expanded.value ? 'Collapse subagents' : 'Expand subagents',
      icon: expanded.value ? 'i-lucide-chevrons-down-up' : 'i-lucide-chevrons-up-down',
      onSelect: toggleSubagents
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
  // A row is removable only once it's terminal — never while live.
  if (!isActiveRunStatus(props.group.status)) {
    groups.push([
      {
        label: 'Remove from Agents',
        description: 'The chat is kept',
        icon: 'i-lucide-list-x',
        onSelect: removeRuns
      }
    ])
  }
  return groups
})

// Shared live clock. A subagent can outlive its run's active status (the turn
// parks while it works), so either keeps it ticking; finished rows don't subscribe.
const now = useSharedNowWhile(
  () => isActiveRunStatus(props.group.status) || hasRunningSubagent.value
)

function openSubagentModal(taskId: string): void {
  emit('open-subagent', { conversationId: props.group.conversationId, taskId })
}

const primaryModel = computed(() => props.group.models[0])
const extraModels = computed(() => Math.max(0, props.group.models.length - 1))

const compactCost = computed(() => formatCostCompact(props.group.costUsd))
const exactCost = computed(() => formatCost(props.group.costUsd))

const duration = computed(() => {
  const live = isActiveRunStatus(props.group.status)
  // Re-read `now` so the computed re-evaluates each tick for live rows.
  const end = live ? new Date(now.value).toISOString() : props.group.updatedAt
  return formatDuration(props.group.startedAt, end)
})

const lastActivity = computed(() =>
  props.group.updatedAt ? timeAgo(props.group.updatedAt, props.relativeNow) : ''
)
const lastActivityExact = computed(() =>
  props.group.updatedAt ? new Date(props.group.updatedAt).toLocaleString() : ''
)

/** D5: a text pill only for Needs input, Error and Timed out. */
const attention = computed<{ label: string; icon: string; color: BadgeProps['color'] } | undefined>(
  () => {
    if (needsInput.value) return { label: 'Needs input', icon: 'i-lucide-hand', color: 'warning' }
    if (props.group.status === 'error')
      return { label: 'Error', icon: 'i-lucide-circle-alert', color: 'error' }
    if (props.group.status === 'timed-out')
      return { label: 'Timed out', icon: 'i-lucide-clock-alert', color: 'warning' }
    return undefined
  }
)

const statusLabel = computed(() => RUN_STATUS_LABELS[props.group.status])
const statusDotClass = computed(() => dotClassFor(props.group.status))
</script>
