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
        class="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6"
        :class="canScrollDown ? SCROLL_FADE_MASK : ''"
        @scroll="updateScrollFade"
      >
        <div ref="contentEl">
          <SubagentDetail
            v-if="task"
            :task="task"
            :steps="steps"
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
import { useSubagentStatus } from '@renderer/composables/useSubagentStatus'
import { SCROLL_FADE_MASK, useScrollFade } from '@renderer/composables/useScrollFade'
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

const backgroundTasksStore = useBackgroundTasksStore()
const chatStore = useChatStore()
const task = computed(() => backgroundTasksStore.subagentTask(props.conversationId, props.taskId))
const steps = computed(() => backgroundTasksStore.subagentSteps(props.conversationId, props.taskId))

const scrollEl = ref<HTMLElement | null>(null)
const contentEl = ref<HTMLElement | null>(null)
const { canScrollDown, update: updateScrollFade } = useScrollFade(scrollEl, contentEl)

const { title, role, model, statusLabel, statusColor, isRunning, durationLabel } =
  useSubagentStatus(
    () => task.value,
    undefined,
    () => props.open,
    () => chatStore.agentActivity.get(props.conversationId ?? '')?.model,
    chatStore.modelLabel
  )
</script>
