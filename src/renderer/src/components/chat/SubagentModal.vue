<template>
  <UModal
    :open="open"
    scrollable
    :ui="{ content: 'max-w-2xl' }"
    @update:open="$emit('update:open', $event)"
  >
    <template #title>
      <SubagentHeaderMeta
        class="pe-8"
        :title="title"
        :role="role"
        :model="model"
        :status-label="statusLabel"
        :status-color="statusColor"
        :is-running="isRunning"
        :duration-label="durationLabel"
      />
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
import SubagentHeaderMeta from './SubagentHeaderMeta.vue'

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
