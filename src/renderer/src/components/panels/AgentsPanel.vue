<template>
  <div
    class="h-full flex flex-col overflow-hidden"
    data-tour-id="agents"
  >
    <!-- Header -->
    <div class="shrink-0 flex items-center justify-between gap-2 px-3 py-2 border-b border-default">
      <div class="flex items-center gap-2 min-w-0">
        <UIcon
          name="i-lucide-bot"
          class="size-4 text-muted shrink-0"
        />
        <h2 class="type-panel-title text-highlighted">Agents</h2>
      </div>
      <span
        v-if="totalCount > 0"
        class="text-xs text-muted tabular-nums"
      >
        {{ totalCount }}
      </span>
    </div>

    <!-- Empty state -->
    <div
      v-if="totalCount === 0"
      class="flex-1 flex flex-col items-center justify-center gap-3 text-center px-6"
    >
      <UIcon
        name="i-lucide-bot"
        class="size-10 text-dimmed"
      />
      <div>
        <p class="type-item-title text-muted">No agent runs yet</p>
        <p class="text-xs text-dimmed mt-1">
          Send a message to an agent and its run will appear here.
        </p>
      </div>
    </div>

    <!-- Run list -->
    <div
      v-else
      class="flex-1 min-h-0 overflow-y-auto px-3 py-3 flex flex-col gap-4"
    >
      <!-- Running runs (live, on top) -->
      <section
        v-if="runningRuns.length > 0"
        class="flex flex-col gap-2"
      >
        <h3 class="type-section-label text-dimmed flex items-center gap-1.5">
          Active
          <span class="text-muted tabular-nums">{{ runningRuns.length }}</span>
        </h3>
        <AgentRunCard
          v-for="run in runningRuns"
          :key="`${run.conversationId}::${run.model}`"
          :run="run"
          @open-subagent="openSubagentModal"
        />
      </section>

      <!-- History runs (terminal, below) -->
      <section
        v-if="historyRuns.length > 0"
        class="flex flex-col gap-2"
      >
        <div class="flex items-center justify-between gap-2">
          <h3 class="type-section-label text-dimmed flex items-center gap-1.5">
            History
            <span class="text-muted tabular-nums">{{ historyRuns.length }}</span>
          </h3>
          <UTooltip text="Delete all runs in history">
            <button
              type="button"
              class="type-micro text-dimmed hover:text-error transition-colors"
              @click="agentRunsStore.clearHistory()"
            >
              Clear
            </button>
          </UTooltip>
        </div>
        <AgentRunCard
          v-for="run in historyRuns"
          :key="`${run.conversationId}::${run.model}`"
          :run="run"
          @open-subagent="openSubagentModal"
        />
      </section>

      <!-- Jobs a panel ran itself, outside any chat (Prose AI actions) -->
      <section
        v-for="group in detachedGroups"
        :key="group.owner"
        class="flex flex-col gap-1"
      >
        <h3 class="type-section-label text-dimmed flex items-center gap-1.5">
          {{ group.label }}
          <span class="text-muted tabular-nums">{{ group.tasks.length }}</span>
        </h3>
        <SubagentRow
          v-for="task in group.tasks"
          :key="task.id"
          :task="task"
          :model="displayableModel(task.subagent?.model)"
          :now="now"
          @open="openSubagentModal({ conversationId: group.owner, taskId: task.id })"
        />
      </section>
    </div>

    <SubagentModal
      :conversation-id="selectedConversationId"
      :task-id="selectedSubagentTaskId"
      :open="subagentModalOpen"
      @update:open="subagentModalOpen = $event"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useAgentRunsStore } from '@renderer/stores/agentRuns'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { displayableModel, useSharedNowWhile } from '@renderer/composables/useSubagentStatus'
import { PROSE_AI_OWNER } from '@shared/prose'
import type { BackgroundTask } from '@shared/streamEvents'
import AgentRunCard from '../agents/AgentRunCard.vue'
import SubagentRow from '../agents/SubagentRow.vue'
import SubagentModal from '@renderer/components/chat/SubagentModal.vue'

const agentRunsStore = useAgentRunsStore()
// Bind to the reactive store getters so live cost/status updates flow through.
const { runningRuns, historyRuns } = storeToRefs(agentRunsStore)

const DETACHED_LABELS: Record<string, string> = { [PROSE_AI_OWNER]: 'Prose AI' }

// Subagents with no chat to hang off, grouped by the panel that ran them.
const backgroundTasksStore = useBackgroundTasksStore()
const detachedGroups = computed(() => {
  const groups = new Map<string, BackgroundTask[]>()
  for (const { owner, task } of backgroundTasksStore.detachedSubagents()) {
    groups.set(owner, [...(groups.get(owner) ?? []), task])
  }
  return [...groups].map(([owner, tasks]) => ({
    owner,
    label: DETACHED_LABELS[owner] ?? 'Panel jobs',
    tasks: tasks.reverse()
  }))
})
const now = useSharedNowWhile(() =>
  detachedGroups.value.some((g) => g.tasks.some((t) => t.status === 'running'))
)

const totalCount = computed(
  () =>
    runningRuns.value.length +
    historyRuns.value.length +
    detachedGroups.value.reduce((n, g) => n + g.tasks.length, 0)
)

// The id stays set on close so the modal doesn't flash empty during its close transition.
const selectedConversationId = ref<string | null>(null)
const selectedSubagentTaskId = ref<string | null>(null)
const subagentModalOpen = ref(false)

function openSubagentModal(payload: { conversationId: string; taskId: string }): void {
  selectedConversationId.value = payload.conversationId
  selectedSubagentTaskId.value = payload.taskId
  subagentModalOpen.value = true
}
</script>
