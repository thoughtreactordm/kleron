<template>
  <div class="h-full flex flex-col overflow-hidden">
    <!-- Header -->
    <div class="shrink-0 flex items-center justify-between gap-2 px-3 py-2 border-b border-default">
      <div class="flex items-center gap-2 min-w-0">
        <UIcon
          name="i-lucide-bot"
          class="size-4 text-muted shrink-0"
        />
        <h2 class="text-sm font-semibold text-highlighted">Agents</h2>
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
        <p class="text-sm font-medium text-muted">No agent runs yet</p>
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
        <h3
          class="text-[11px] font-semibold uppercase tracking-wide text-dimmed flex items-center gap-1.5"
        >
          Active
          <span class="text-muted tabular-nums">{{ runningRuns.length }}</span>
        </h3>
        <AgentRunCard
          v-for="run in runningRuns"
          :key="run.conversationId"
          :run="run"
        />
      </section>

      <!-- History runs (terminal, below) -->
      <section
        v-if="historyRuns.length > 0"
        class="flex flex-col gap-2"
      >
        <div class="flex items-center justify-between gap-2">
          <h3
            class="text-[11px] font-semibold uppercase tracking-wide text-dimmed flex items-center gap-1.5"
          >
            History
            <span class="text-muted tabular-nums">{{ historyRuns.length }}</span>
          </h3>
          <UTooltip text="Delete all runs in history">
            <button
              type="button"
              class="text-[11px] font-medium text-dimmed hover:text-error transition-colors"
              title="Delete all runs in history"
              @click="agentRunsStore.clearHistory()"
            >
              Clear
            </button>
          </UTooltip>
        </div>
        <AgentRunCard
          v-for="run in historyRuns"
          :key="run.conversationId"
          :run="run"
        />
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useAgentRunsStore } from '@renderer/stores/agentRuns'
import AgentRunCard from '../agents/AgentRunCard.vue'

const agentRunsStore = useAgentRunsStore()
// Bind to the reactive store getters so live cost/status updates flow through.
const { runningRuns, historyRuns } = storeToRefs(agentRunsStore)

const totalCount = computed(() => runningRuns.value.length + historyRuns.value.length)
</script>
