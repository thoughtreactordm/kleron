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
import AgentRunCard from '../agents/AgentRunCard.vue'
import SubagentModal from '@renderer/components/chat/SubagentModal.vue'

const agentRunsStore = useAgentRunsStore()
// Bind to the reactive store getters so live cost/status updates flow through.
const { runningRuns, historyRuns } = storeToRefs(agentRunsStore)

const totalCount = computed(() => runningRuns.value.length + historyRuns.value.length)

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
