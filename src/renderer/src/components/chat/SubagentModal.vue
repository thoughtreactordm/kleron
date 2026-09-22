<template>
  <UModal
    :open="open"
    scrollable
    :ui="{ content: 'max-w-2xl' }"
    @update:open="$emit('update:open', $event)"
  >
    <template #title>
      <div class="flex min-w-0 flex-wrap items-center gap-2 pe-8">
        <UIcon
          name="i-lucide-bot"
          class="size-4 shrink-0 text-primary"
        />
        <span class="truncate font-semibold text-highlighted">{{ title }}</span>
        <UBadge
          v-if="role"
          :label="role"
          size="sm"
          variant="subtle"
          color="neutral"
        />
        <UBadge
          v-if="model"
          :label="model"
          size="sm"
          variant="subtle"
          color="neutral"
          class="font-mono"
        />
        <UBadge
          :label="statusLabel"
          :color="statusColor"
          size="sm"
          variant="subtle"
          :leading-icon="isRunning ? 'i-lucide-loader-circle' : undefined"
          :ui="isRunning ? { leadingIcon: 'animate-spin' } : undefined"
        />
        <span
          v-if="durationLabel"
          class="text-xs tabular-nums text-muted"
          >{{ durationLabel }}</span
        >
      </div>
    </template>

    <template #body>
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
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useChatStore } from '@renderer/stores/chat'
import { useSubagentStatus } from '@renderer/composables/useSubagentStatus'
import SubagentDetail from './SubagentDetail.vue'

/**
 * A view into one subagent, opened from ChatWaitingBar and AgentRunCard. Reads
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

const { title, role, model, statusLabel, statusColor, isRunning, durationLabel } =
  useSubagentStatus(
    () => task.value,
    undefined,
    () => props.open,
    () => chatStore.agentActivity.get(props.conversationId ?? '')?.model
  )
</script>
