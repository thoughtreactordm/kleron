<template>
  <div
    ref="root"
    class="@container/agents h-full flex flex-col overflow-hidden"
    data-tour-id="agents"
  >
    <!-- The tab already says Agents, so the header is the search. -->
    <PanelHeader>
      <UInput
        v-model="query"
        aria-label="Search agents"
        icon="i-lucide-search"
        placeholder="Search agents..."
        size="sm"
        class="min-w-0 flex-1"
        :ui="{ trailing: 'pointer-events-auto' }"
        @keydown.escape="query = ''"
      >
        <template
          v-if="query"
          #trailing
        >
          <UButton
            icon="i-lucide-x"
            size="2xs"
            variant="ghost"
            color="neutral"
            aria-label="Clear search"
            @click="query = ''"
          />
        </template>
      </UInput>
      <template
        v-if="headerSummary"
        #actions
      >
        <span class="text-xs text-muted tabular-nums truncate">
          {{ headerSummary }}
        </span>
      </template>
    </PanelHeader>

    <PanelEmpty
      v-if="totalCount === 0 && query.trim()"
      icon="i-lucide-search-x"
      :title="noMatchTitle"
      description="Search looks at the chat title, agent, model and branch."
    />

    <!-- Empty state -->
    <div
      v-else-if="totalCount === 0"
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

    <div
      v-else
      class="flex-1 min-h-0 overflow-y-auto px-2 py-3 flex flex-col gap-4"
    >
      <!-- D1: docked wide, the panel becomes an analytical table. It and the
           list are different trees, so the swap is a v-if, not CSS. -->
      <AgentRunTable
        v-if="isWide"
        :relative-now="relativeNow"
        :query="query"
        class="px-1"
        @open-subagent="openSubagentModal"
      />

      <!-- Run list: one row per conversation, sectioned per D8 -->
      <template v-else>
        <section
          v-for="section in sections"
          :key="section.key"
          class="flex flex-col gap-0.5"
        >
          <div class="flex items-center justify-between gap-2 px-1 min-h-6">
            <h2 class="flex items-center">
              <!-- D9: History collapses to this header alone -->
              <UButton
                v-if="section.key === 'history'"
                color="neutral"
                variant="link"
                size="xs"
                :icon="historyCollapsed ? 'i-lucide-chevron-right' : 'i-lucide-chevron-down'"
                :aria-expanded="!historyCollapsed"
                class="type-section-label text-dimmed gap-1.5 -ml-0.5 p-0"
                @click="historyCollapsed = !historyCollapsed"
              >
                {{ section.label }}
                <span class="text-muted tabular-nums">{{ section.count }}</span>
              </UButton>
              <span
                v-else
                class="type-section-label text-dimmed flex items-center gap-1.5"
              >
                {{ section.label }}
                <span class="text-muted tabular-nums">{{ section.count }}</span>
              </span>
            </h2>
            <UButton
              v-if="section.key === 'history'"
              size="xs"
              variant="ghost"
              color="neutral"
              label="Clear"
              @click="requestClearHistory"
            />
          </div>
          <template
            v-for="block in section.blocks"
            :key="block.key"
          >
            <h3
              v-if="block.label"
              class="type-section-label text-dimmed px-1 pt-1.5 pb-0.5"
            >
              {{ block.label }}
            </h3>
            <AgentRunRow
              v-for="group in block.groups"
              :key="group.conversationId"
              :group="group"
              :relative-now="relativeNow"
              @open-subagent="openSubagentModal"
            />
          </template>
          <UButton
            v-if="section.hidden > 0"
            size="xs"
            variant="ghost"
            color="neutral"
            :label="`Show ${section.hidden} more`"
            class="self-start"
            @click="historyLimit += HISTORY_PAGE_SIZE"
          />
        </section>
      </template>

      <!-- Jobs a panel ran itself, outside any chat (Prose AI actions) -->
      <section
        v-for="group in detachedGroups"
        :key="group.owner"
        class="flex flex-col gap-1 px-1"
      >
        <h2 class="type-section-label text-dimmed flex items-center gap-1.5">
          {{ group.label }}
          <span class="text-muted tabular-nums">{{ group.tasks.length }}</span>
        </h2>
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

<script lang="ts">
import { ref } from 'vue'
import { HISTORY_PAGE_SIZE } from '../agents/runFormat'

// D9: History's collapsed state and revealed count live at module scope, so
// they survive the panel re-mounting (a dock move, a layout switch) for the
// rest of the session without becoming a settings key.
const historyCollapsed = ref(false)
const historyLimit = ref(HISTORY_PAGE_SIZE)
</script>

<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useResizeObserver, useTimestamp } from '@vueuse/core'
import { useAgentRunsStore } from '@renderer/stores/agentRuns'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { displayableModel, useSharedNowWhile } from '@renderer/composables/useSubagentStatus'
import { useClearRunHistory } from '@renderer/composables/useClearRunHistory'
import { PROSE_AI_OWNER } from '@shared/prose'
import type { ConversationRunGroup } from '@shared/agents/run'
import { WIDGET_TASK_OWNER_PREFIX, type BackgroundTask } from '@shared/streamEvents'
import { pageHistoryByDay, runGroupMatches } from '../agents/runFormat'
import { fuzzyScore } from '@renderer/utils/fuzzyScore'
import PanelHeader from './_shared/PanelHeader.vue'
import PanelEmpty from './_shared/PanelEmpty.vue'
import AgentRunRow from '../agents/AgentRunRow.vue'
import AgentRunTable from '../agents/AgentRunTable.vue'
import SubagentRow from '../agents/SubagentRow.vue'
import SubagentModal from '@renderer/components/chat/SubagentModal.vue'

// D1: wide (analytical) mode from 42rem of panel width, the `@2xl` container size.
const WIDE_MIN_REM = 42
const root = ref<HTMLElement>()
const isWide = ref(false)
useResizeObserver(root, ([entry]) => {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  isWide.value = entry.contentRect.width >= WIDE_MIN_REM * rem
})

const agentRunsStore = useAgentRunsStore()
// Bind to the reactive store getters so live cost/status updates flow through.
const { needsInputGroups, runningGroups, idleGroups, historyGroups } = storeToRefs(agentRunsStore)
const { requestClearHistory } = useClearRunHistory()

// Fuzzy search over the rows. Sections and counts follow the filtered rows;
// the header summary stays on everything, since it reports what's live.
const query = ref('')
function matching(groups: ConversationRunGroup[]): ConversationRunGroup[] {
  return query.value.trim() ? groups.filter((g) => runGroupMatches(query.value, g)) : groups
}
const noMatchTitle = computed(() => `No agents match "${query.value.trim()}"`)

const DETACHED_LABELS: Record<string, string> = { [PROSE_AI_OWNER]: 'Prose AI' }

function detachedOwnerLabel(owner: string): string {
  if (owner.startsWith(WIDGET_TASK_OWNER_PREFIX)) {
    return `Widget: ${owner.slice(WIDGET_TASK_OWNER_PREFIX.length)}`
  }
  return DETACHED_LABELS[owner] ?? 'Panel jobs'
}

// Subagents with no chat to hang off, grouped by the panel that ran them.
const backgroundTasksStore = useBackgroundTasksStore()
// Which finished conversations had subagents, without loading them (D11). It
// logs its own failure; rows then just load on expand.
void backgroundTasksStore.loadPersistedCounts()
const detachedGroups = computed(() => {
  const groups = new Map<string, BackgroundTask[]>()
  const q = query.value.trim()
  for (const { owner, task } of backgroundTasksStore.detachedSubagents()) {
    if (q && fuzzyScore(q, task.label) === 0) continue
    groups.set(owner, [...(groups.get(owner) ?? []), task])
  }
  return [...groups].map(([owner, tasks]) => ({
    owner,
    label: detachedOwnerLabel(owner),
    tasks: tasks.reverse()
  }))
})
const now = useSharedNowWhile(() =>
  detachedGroups.value.some((g) => g.tasks.some((t) => t.status === 'running'))
)

// Relative times ("3m ago") only change by the minute, so one slow panel-wide
// clock serves every row instead of a 1s tick per row. It also re-buckets
// History's day subheads when midnight passes.
const relativeNow = useTimestamp({ interval: 60_000 })

interface RunSection {
  key: string
  label: string
  count: number
  /** Rows under optional subheads; only History has more than one, labelled by day (D9). */
  blocks: { key: string; label?: string; groups: ConversationRunGroup[] }[]
  /** Rows held back behind "Show N more". */
  hidden: number
}

function plainSection(key: string, label: string, groups: ConversationRunGroup[]): RunSection {
  return { key, label, count: groups.length, blocks: [{ key, groups }], hidden: 0 }
}

const historySection = computed<RunSection>(() => {
  const groups = matching(historyGroups.value)
  const base = { key: 'history', label: 'History', count: groups.length }
  if (historyCollapsed.value) return { ...base, blocks: [], hidden: 0 }
  const { days, hidden } = pageHistoryByDay(groups, historyLimit.value, relativeNow.value)
  return { ...base, blocks: days.map((d) => ({ ...d, groups: d.items })), hidden }
})

// D8 order. Needs input comes first so a waiting conversation tops the panel.
const sections = computed(() =>
  [
    plainSection('needs-input', 'Needs input', matching(needsInputGroups.value)),
    plainSection('running', 'Running', matching(runningGroups.value)),
    plainSection('idle', 'Idle', matching(idleGroups.value)),
    historySection.value
  ].filter((s) => s.count > 0)
)

const totalCount = computed(
  () =>
    sections.value.reduce((n, s) => n + s.count, 0) +
    detachedGroups.value.reduce((n, g) => n + g.tasks.length, 0)
)

// A11: what's happening now, not a sum of everything listed. Zero parts are hidden.
const headerSummary = computed(() =>
  [
    runningGroups.value.length && `${runningGroups.value.length} running`,
    needsInputGroups.value.length &&
      `${needsInputGroups.value.length} ${needsInputGroups.value.length === 1 ? 'needs' : 'need'} input`
  ]
    .filter(Boolean)
    .join(' · ')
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
