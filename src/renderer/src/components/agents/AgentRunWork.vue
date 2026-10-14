<template>
  <!-- D10: subagents and background tasks one level deep, with no surrounding box.
       Mounted only while its row is expanded, which is when it loads (D11). -->
  <div class="flex flex-col gap-0.5">
    <div
      v-if="isLoading && !hasWork"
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
      @open="emit('open-subagent', { conversationId: group.conversationId, taskId: task.id })"
    />
  </div>
</template>

<script setup lang="ts">
import { onMounted } from 'vue'
import type { ConversationRunGroup } from '@shared/agents/run'
import { isActiveRunStatus } from '@shared/agents/run'
import type { BackgroundTask } from '@shared/streamEvents'
import { backgroundTaskIcon } from '@renderer/utils/backgroundTaskIcon'
import { displayableModel, useSharedNowWhile } from '@renderer/composables/useSubagentStatus'
import { loadRunWork, useRunGroupWork } from '@renderer/composables/useRunGroupWork'
import SubagentRow from './SubagentRow.vue'

const props = defineProps<{ group: ConversationRunGroup }>()

const emit = defineEmits<{
  'open-subagent': [payload: { conversationId: string; taskId: string }]
}>()

const { subagents, backgroundTasks, runningSubagents, hasWork, isLoading } = useRunGroupWork(
  () => props.group.conversationId
)

// loadRunWork reports its own failure.
onMounted(() => void loadRunWork(props.group.conversationId))

/** `inherit` and unresolved server enums defer to the conversation's current model. */
function subagentModel(task: BackgroundTask): string | undefined {
  return displayableModel(task.subagent?.model) ?? props.group.models[0]
}

// Shared live clock. A subagent can outlive its run's active status (the turn
// parks while it works), so either keeps it ticking; finished rows don't subscribe.
const now = useSharedNowWhile(
  () => isActiveRunStatus(props.group.status) || runningSubagents.value > 0
)
</script>
