<template>
  <UContextMenu
    :items="menuRef?.menuItems ?? []"
    :modal="false"
    :content="{ onCloseAutoFocus: handleContextCloseAutoFocus }"
  >
    <div
      v-bind="$attrs"
      data-agent-run-row
      :data-conversation-id="group.conversationId"
      class="group rounded-md px-2 py-1.5 flex flex-col gap-1 transition-colors hover:bg-elevated/60 focus-within:bg-elevated/60"
      :class="isDragging && 'opacity-40'"
    >
      <!-- D7: the title area is the row's one click target and focuses the chat.
         The action menu is its sibling, never a descendant, so the row holds no
         nested interactive elements. -->
      <div class="flex items-start gap-1">
        <div
          v-if="renaming"
          class="flex-1 min-w-0 flex items-center gap-2 py-0.5"
          @click.stop
          @dragstart.stop.prevent
        >
          <AgentRunIcon
            :conversation-id="group.conversationId"
            :agent-icon="group.agentIcon"
            class="shrink-0"
          />
          <UInput
            ref="renameInputRef"
            v-model="renameDraft"
            size="xs"
            aria-label="Rename chat"
            data-agent-run-rename-input
            class="flex-1 min-w-0"
            @keydown.enter.prevent="commitRename"
            @keydown.escape.prevent="cancelRename"
            @blur="commitRename"
          />
        </div>

        <button
          v-else
          type="button"
          class="flex-1 min-w-0 flex flex-col gap-0.5 rounded-sm text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          @click="focusConversation"
        >
          <!-- Line 1: icon · title · attention pill · status dot · trailing meta -->
          <span class="w-full flex items-center gap-2 min-w-0">
            <AgentRunIcon
              :conversation-id="group.conversationId"
              :agent-icon="group.agentIcon"
              class="shrink-0"
            />
            <span class="flex-1 min-w-0 type-item-title text-highlighted truncate">
              {{ group.title }}
            </span>
            <!-- WS57-5: Needs input rows surface their parent group as a pill. -->
            <ChatGroupPill
              v-if="showGroupPill && resolvedChatGroup"
              :group="resolvedChatGroup"
              class="shrink-0"
            />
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
            class="w-full flex items-center gap-2 pl-7 text-xs text-muted min-w-0"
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

        <AgentRunMenu
          ref="menuRef"
          :group="group"
          @rename="startRename"
        />
      </div>

      <!-- Line 3 (D10): subagents and background tasks fold into one summary chip.
         Live rows show it while they have work; any row can open it from the
         menu. -->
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
          class="px-0.5 py-0.5 text-muted"
        >
          <AgentRunWorkSummary :parts="summary" />
        </UButton>

        <template #content>
          <AgentRunWork
            :group="group"
            class="pt-0.5 pl-5"
            @open-subagent="emit('open-subagent', $event)"
          />
        </template>
      </UCollapsible>
    </div>
  </UContextMenu>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import type { ConversationRunGroup } from '@shared/agents/run'
import { isActiveRunStatus } from '@shared/agents/run'
import type { ChatGroup } from '@shared/chatDb'
import { formatCost, formatCostCompact, formatDuration, runGroupEnd } from './runFormat'
import { RUN_STATUS_LABELS, runAttention, statusDotClass as dotClassFor } from './runStatusStyle'
import { timeAgo } from '@renderer/utils/timeAgo'
import { notifyError } from '@renderer/utils/notifyError'
import { useWorktreesStore } from '@renderer/stores/worktrees'
import { useLayoutStore } from '@renderer/stores/layout'
import { useChatStore } from '@renderer/stores/chat'
import { useSharedNowWhile } from '@renderer/composables/useSubagentStatus'
import { useRunGroupWork } from '@renderer/composables/useRunGroupWork'
import ChatGroupPill from '@renderer/components/chat/ChatGroupPill.vue'
import AgentRunIcon from './AgentRunIcon.vue'
import AgentRunMenu from './AgentRunMenu.vue'
import AgentRunWork from './AgentRunWork.vue'
import AgentRunWorkSummary from './AgentRunWorkSummary.vue'

defineOptions({ inheritAttrs: false })

const props = defineProps<{
  group: ConversationRunGroup
  /** A slow panel-wide clock (epoch ms) that keeps the relative time fresh. */
  relativeNow: number
  /** Parent chat group if the conversation belongs to one. */
  chatGroup?: ChatGroup | null
  /** Show the parent group pill beside the title (used in Needs input). */
  showGroupPill?: boolean
  /** Visual state while this row is being dragged. */
  isDragging?: boolean
}>()

const emit = defineEmits<{
  'open-subagent': [payload: { conversationId: string; taskId: string }]
}>()

// Background-attention: this conversation has a pending permission or question.
// Surfaced here (an existing global surface) so a background request can be
// found and focused without a second notification center (WS17-5).
const chatStore = useChatStore()
const resolvedChatGroup = computed<ChatGroup | null>(() => {
  if (props.chatGroup !== undefined) return props.chatGroup
  const conv = chatStore.conversations.find((c) => c.id === props.group.conversationId)
  if (!conv?.groupId) return null
  return chatStore.chatGroups.find((g) => g.id === conv.groupId) ?? null
})

// The title button focuses its conversation in chat — focus only; never starts
// or stops a stream (D-PANEL). Grouped chats co-dock via openConversationInGroup.
const layoutStore = useLayoutStore()
async function focusConversation(): Promise<void> {
  const gid = resolvedChatGroup.value?.id ?? null
  if (gid) {
    try {
      await layoutStore.openConversationInGroup(props.group.conversationId, gid)
    } catch (e) {
      notifyError({ title: "Couldn't open chat", error: e })
    }
    return
  }
  await layoutStore.showConversationPanel(props.group.conversationId)
}

// Inline chat rename: calls chatStore.renameConversation, which sets titleManuallySet = true.
const menuRef = ref<{
  menuItems: DropdownMenuItem[][]
  handleCloseAutoFocus: (e: Event) => void
} | null>(null)

function handleContextCloseAutoFocus(e: Event): void {
  menuRef.value?.handleCloseAutoFocus(e)
}

const renaming = ref(false)
const renameDraft = ref('')
const renameInputRef = ref<{ inputRef?: HTMLInputElement } | null>(null)

function startRename(): void {
  renaming.value = true
  renameDraft.value = props.group.title
  void nextTick(() => {
    setTimeout(() => {
      renameInputRef.value?.inputRef?.focus()
      renameInputRef.value?.inputRef?.select()
    }, 0)
  })
}

function cancelRename(): void {
  renaming.value = false
  renameDraft.value = ''
}

async function commitRename(): Promise<void> {
  if (!renaming.value) return
  const next = renameDraft.value.trim()
  renaming.value = false
  renameDraft.value = ''
  if (!next || next === props.group.title) return
  try {
    await chatStore.renameConversation(props.group.conversationId, next)
  } catch (e) {
    notifyError({ title: "Couldn't rename chat", error: e })
  }
}
const needsInput = computed(() =>
  chatStore.conversationsNeedingInput.includes(props.group.conversationId)
)

// WS20-3: this conversation's cold DB hydrate is in flight (per-row projection).
const isHydrating = computed(() => chatStore.isHydratingFor(props.group.conversationId))

// Needs input and Running rows get the second line; Idle and History stay one line.
const isLive = computed(() => needsInput.value || props.group.status === 'running')

const worktreesStore = useWorktreesStore()
const isDiscarding = computed(
  () => worktreesStore.byConversationId(props.group.conversationId)[0]?.status === 'discarding'
)

const { showBackgroundTasks, hasWork, hasLiveWork, summary, expanded } = useRunGroupWork(
  () => props.group.conversationId
)

// D14: `agents.showBackgroundTasks` gates the whole summary. Line 3 appears on
// live rows that have work, and on any row the user expanded.
const showSummary = computed(
  () =>
    showBackgroundTasks.value &&
    (expanded.value || (hasWork.value && (isLive.value || hasLiveWork.value)))
)

// Shared live clock for the duration; finished rows don't subscribe.
const now = useSharedNowWhile(() => isActiveRunStatus(props.group.status))

const primaryModel = computed(() => props.group.models[0])
const extraModels = computed(() => Math.max(0, props.group.models.length - 1))

const compactCost = computed(() => formatCostCompact(props.group.costUsd))
const exactCost = computed(() => formatCost(props.group.costUsd))

const duration = computed(() =>
  formatDuration(props.group.startedAt, runGroupEnd(props.group, now.value))
)
const lastActivity = computed(() =>
  props.group.updatedAt ? timeAgo(props.group.updatedAt, props.relativeNow) : ''
)
const lastActivityExact = computed(() =>
  props.group.updatedAt ? new Date(props.group.updatedAt).toLocaleString() : ''
)

const attention = computed(() => runAttention(props.group.status, needsInput.value))

const statusLabel = computed(() => RUN_STATUS_LABELS[props.group.status])
const statusDotClass = computed(() => dotClassFor(props.group.status))
</script>
