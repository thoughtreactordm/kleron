<template>
  <!-- Not `scrollable`: the body scrolls inside a fixed frame, so the title and
       close button stay pinned above long transcripts. -->
  <UModal
    :open="open"
    :ui="{
      content: 'max-w-4xl',
      header: 'shrink-0',
      body: 'flex min-h-0 flex-col overflow-hidden p-0 sm:p-0'
    }"
    @update:open="$emit('update:open', $event)"
  >
    <template #title>
      <SubagentHeaderMeta
        class="pe-8"
        wrap-title
        :title="title"
        :role="role"
        :model="model"
        :brand-icon="brandIcon"
        :brand-label="brandLabel"
        :brand-color="brandColor"
        :status="status"
        :status-label="statusLabel"
        :status-color="statusColor"
        :is-running="isRunning"
        :duration-label="durationLabel"
      />
    </template>

    <!-- The body hands scrolling to this inner element so it can be measured
         for the bottom fade; the content wrapper is observed as the transcript
         streams in. -->
    <template #body>
      <div
        ref="scrollEl"
        class="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6 sm:py-6"
        :class="canScrollDown ? SCROLL_FADE_MASK : ''"
        :data-chat-density="chatDensity"
        @scroll="updateScrollFade"
      >
        <div
          ref="contentEl"
          class="min-w-0"
        >
          <SubagentDetail
            v-if="task"
            :task="task"
            :steps="steps"
            surface="modal"
          />
          <p
            v-else
            class="text-sm italic text-muted"
          >
            This subagent is no longer tracked in this session.
          </p>
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useChatStore } from '@renderer/stores/chat'
import { useSettingsStore } from '@renderer/stores/settings'
import { provideChatConversation } from '@renderer/composables/useChatConversation'
import { useSubagentStatus } from '@renderer/composables/useSubagentStatus'
import { SCROLL_FADE_MASK, useScrollFade } from '@renderer/composables/useScrollFade'
import type { ChatDensity } from '@shared/settings/schema'
import SubagentDetail from './SubagentDetail.vue'
import SubagentHeaderMeta from './SubagentHeaderMeta.vue'

/**
 * A view into one subagent, opened from ChatWaitingBar and AgentRunRow. Reads
 * the retained registry by id, so it keeps updating after the task finishes and
 * the row that opened it is gone. Callers keep it mounted outside their `v-if`.
 */
const props = defineProps<{
  conversationId: string | null
  taskId: string | null
  open: boolean
}>()

defineEmits<{
  'update:open': [value: boolean]
}>()

provideChatConversation(computed(() => props.conversationId))

const backgroundTasksStore = useBackgroundTasksStore()
const chatStore = useChatStore()
const settingsStore = useSettingsStore()
const task = computed(() => backgroundTasksStore.subagentTask(props.conversationId, props.taskId))
const steps = computed(() => backgroundTasksStore.subagentSteps(props.conversationId, props.taskId))
const chatDensity = computed(() => (settingsStore.get('chat.density') as ChatDensity) ?? 'cozy')

const scrollEl = ref<HTMLElement | null>(null)
const contentEl = ref<HTMLElement | null>(null)
const { canScrollDown, update: updateScrollFade } = useScrollFade(scrollEl, contentEl)

const {
  title,
  role,
  model,
  brandIcon,
  brandLabel,
  brandColor,
  status,
  statusLabel,
  statusColor,
  isRunning,
  durationLabel
} = useSubagentStatus(
  () => task.value,
  undefined,
  () => props.open,
  () => chatStore.agentActivity.get(props.conversationId ?? '')?.model,
  chatStore.modelLabel,
  () => (props.conversationId ? chatStore.conversationBrand(props.conversationId) : undefined)
)
</script>
