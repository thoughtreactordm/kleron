<template>
  <!-- Wide layout (D1): an analytical view of every conversation's runs. -->
  <div class="flex flex-col gap-3">
    <!-- Summary strip. Today and this week count by local day of last activity. -->
    <dl class="grid grid-cols-5 gap-2">
      <div
        v-for="stat in stats"
        :key="stat.label"
        class="min-w-0 rounded-md ring ring-default px-3 py-2 flex flex-col gap-0.5"
      >
        <dt class="type-section-label text-dimmed truncate">{{ stat.label }}</dt>
        <dd
          class="text-lg font-semibold tabular-nums truncate"
          :class="stat.attention ? 'text-warning' : 'text-highlighted'"
        >
          {{ stat.value }}
        </dd>
      </div>
    </dl>

    <!-- Values a row may or may not have. They sit on the row's second line,
         or in their own column when chosen and the panel has room. -->
    <DefineModels v-slot="{ group }">
      <UTooltip
        v-if="group.models.length"
        :text="group.models.join(', ')"
        :disabled="group.models.length < 2"
      >
        <span class="block min-w-0 truncate font-mono text-xs text-dimmed">
          {{ group.models[0]
          }}<template v-if="group.models.length > 1"> +{{ group.models.length - 1 }}</template>
        </span>
      </UTooltip>
    </DefineModels>
    <DefineBranch v-slot="{ group }">
      <span
        v-if="group.worktreeId && group.branch"
        class="flex min-w-0 items-center gap-1 text-xs text-muted"
      >
        <UIcon
          name="i-lucide-git-branch"
          class="size-3.5 shrink-0"
        />
        <span class="truncate font-mono">{{ group.branch }}</span>
      </span>
    </DefineBranch>

    <div class="flex items-center gap-2">
      <UTabs
        v-model="filter"
        :items="filterItems"
        :content="false"
        variant="pill"
        size="xs"
      />
      <div class="ml-auto flex items-center gap-1">
        <UDropdownMenu
          :items="sortMenuItems"
          :content="{ align: 'end' }"
          :ui="{ content: 'w-44' }"
        >
          <UButton
            size="xs"
            variant="ghost"
            color="neutral"
            :icon="sort.desc ? 'i-lucide-arrow-down-wide-narrow' : 'i-lucide-arrow-up-narrow-wide'"
            :label="sortLabel"
            trailing-icon="i-lucide-chevron-down"
          />
        </UDropdownMenu>
        <UDropdownMenu
          :items="columnMenuItems"
          :content="{ align: 'end' }"
          :ui="{ content: 'w-52' }"
        >
          <UTooltip text="Values without a column show under the title">
            <UButton
              size="xs"
              variant="ghost"
              color="neutral"
              icon="i-lucide-table-2"
              label="Columns"
              trailing-icon="i-lucide-chevron-down"
            />
          </UTooltip>
        </UDropdownMenu>
      </div>
    </div>

    <UTable
      :data="pageRows"
      :columns="columns"
      :column-visibility="columnVisibility"
      :expanded="expandedRows"
      :get-row-id="(group: ConversationRunGroup) => group.conversationId"
      :meta="{ class: { tr: 'group cursor-pointer' } }"
      :empty="FILTER_EMPTY[filter]"
      :ui="{
        root: 'rounded-md ring ring-default',
        th: 'py-1.5 px-3',
        // The sub-row's cell drops its padding so the height animation starts from zero.
        td: 'py-1.5 px-3 align-top has-data-run-work:p-0'
      }"
      @select="(_e: Event, row: TableRow<ConversationRunGroup>) => focusConversation(row.original)"
    >
      <!-- A leading chevron opens the row's subagents. The agent icon centres
           across both lines and carries the status as
           a chip, like an avatar's presence dot. Line 1: title, plus a pill
           only when it needs attention (D5). Line 2: whatever this row has
           that isn't a column. -->
      <template #conversation-cell="{ row }">
        <div class="flex min-w-0 items-center gap-3.5">
          <AgentRunWorkToggle
            v-if="showBackgroundTasks"
            variant="expander"
            :conversation-id="row.original.conversationId"
            class="-ml-1.5 -mr-2"
          />
          <UTooltip :text="RUN_STATUS_LABELS[row.original.status]">
            <UChip
              position="bottom-right"
              size="sm"
              :ui="{ base: statusDotClass(row.original.status) }"
              class="shrink-0"
            >
              <UIcon
                :name="row.original.agentIcon || 'i-lucide-bot'"
                class="size-4 text-muted"
              />
            </UChip>
          </UTooltip>
          <div class="flex min-w-0 flex-1 flex-col gap-0.5">
            <span class="flex min-w-0 items-center gap-2">
              <span class="sr-only">Status: {{ RUN_STATUS_LABELS[row.original.status] }}.</span>
              <span class="min-w-0 truncate type-item-title text-highlighted">
                {{ row.original.title }}
              </span>
              <UBadge
                v-if="attentionOf(row.original)"
                v-bind="attentionOf(row.original)"
                variant="subtle"
                size="sm"
                class="shrink-0"
              />
            </span>
            <span class="flex min-w-0 items-center gap-3 empty:hidden">
              <span
                v-if="row.original.models.length"
                class="min-w-0 shrink-999"
                :class="inlineClass('models')"
              >
                <ReuseModels :group="row.original" />
              </span>
              <span
                v-if="row.original.worktreeId && row.original.branch"
                class="min-w-0"
                :class="inlineClass('branch')"
              >
                <ReuseBranch :group="row.original" />
              </span>
              <AgentRunWorkToggle
                v-if="showBackgroundTasks"
                variant="inline"
                :conversation-id="row.original.conversationId"
                class="shrink-0"
                :class="inlineClass('subagents')"
              />
            </span>
          </div>
        </div>
      </template>

      <template #models-cell="{ row }">
        <span class="block max-w-48">
          <ReuseModels :group="row.original" />
        </span>
      </template>

      <template #branch-cell="{ row }">
        <span class="block max-w-40">
          <ReuseBranch :group="row.original" />
        </span>
      </template>

      <template #subagents-cell="{ row }">
        <AgentRunWorkToggle
          variant="column"
          :conversation-id="row.original.conversationId"
        />
      </template>

      <template #activity-cell="{ row }">
        <div class="flex flex-col items-end gap-0.5 tabular-nums">
          <UTooltip
            v-if="row.original.updatedAt"
            :text="new Date(row.original.updatedAt).toLocaleString()"
          >
            <span class="text-default">{{ timeAgo(row.original.updatedAt, relativeNow) }}</span>
          </UTooltip>
          <span class="text-xs text-muted">
            {{ formatDuration(row.original.startedAt, runGroupEnd(row.original, now)) }}
          </span>
        </div>
      </template>

      <template #cost-cell="{ row }">
        <span
          v-if="row.original.costUsd > 0"
          class="tabular-nums text-default"
          >{{ formatCost(row.original.costUsd) }}</span
        >
        <span
          v-else
          class="text-dimmed"
          >—</span
        >
      </template>

      <template #actions-cell="{ row }">
        <div class="flex justify-end">
          <AgentRunMenu :group="row.original" />
        </div>
      </template>

      <!-- The table mounts this row only while expanded, so the grid-rows
           0fr→1fr transition runs from @starting-style on entry, and a closing
           row stays mounted at 0fr until its exit transition has played. -->
      <template #expanded="{ row }">
        <div
          data-run-work
          class="grid transition-[grid-template-rows,opacity] duration-200 ease-out starting:grid-rows-[0fr] starting:opacity-0 motion-reduce:transition-none"
          :class="
            closingRows.has(row.original.conversationId)
              ? 'grid-rows-[0fr] opacity-0'
              : 'grid-rows-[1fr] opacity-100'
          "
        >
          <div class="min-h-0 overflow-hidden">
            <AgentRunWork
              :group="row.original"
              class="py-1.5 pl-11 pr-3"
              @open-subagent="emit('open-subagent', $event)"
            />
          </div>
        </div>
      </template>
    </UTable>

    <UButton
      v-if="hiddenCount > 0"
      size="xs"
      variant="ghost"
      color="neutral"
      :label="`Show ${hiddenCount} more`"
      class="self-start"
      @click="rowLimit += TABLE_PAGE_SIZE"
    />
  </div>
</template>

<script lang="ts">
import { ref } from 'vue'

type RunFilter = 'all' | 'active' | 'history'
type SortId = 'lastActivity' | 'duration' | 'cost'

const TABLE_PAGE_SIZE = 25

const SORT_OPTIONS: { id: SortId; label: string }[] = [
  { id: 'lastActivity', label: 'Last activity' },
  { id: 'duration', label: 'Duration' },
  { id: 'cost', label: 'Cost' }
]

/** Values a row may or may not have, in the order their columns appear. */
const FACETS = [
  { id: 'subagents', label: 'Subagents' },
  { id: 'models', label: 'Models' },
  { id: 'branch', label: 'Branch' }
] as const
type FacetId = (typeof FACETS)[number]['id']

// A chosen value gets its own column only from 64rem of panel width (the
// @5xl container size); narrower, it stays on the row's second line.
const PROMOTED_CELL = 'hidden @5xl/agents:table-cell'
const PROMOTED_INLINE = '@5xl/agents:hidden'

// Filter, sort and revealed rows live at module scope, like History's state in
// AgentsPanel, so they survive the panel swapping layouts or re-mounting.
const filter = ref<RunFilter>('all')
const sort = ref<{ id: SortId; desc: boolean }>({ id: 'lastActivity', desc: true })
const rowLimit = ref(TABLE_PAGE_SIZE)
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, watch, watchEffect } from 'vue'
import { storeToRefs } from 'pinia'
import { createReusableTemplate } from '@vueuse/core'
import type { DropdownMenuItem, TableColumn, TableRow, TabsItem } from '@nuxt/ui'
import type { ConversationRunGroup } from '@shared/agents/run'
import { useAgentRunsStore } from '@renderer/stores/agentRuns'
import { useChatStore } from '@renderer/stores/chat'
import { useLayoutStore } from '@renderer/stores/layout'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSharedNowWhile } from '@renderer/composables/useSubagentStatus'
import { isRunWorkExpanded, latchRunWorkOpen } from '@renderer/composables/useRunGroupWork'
import { timeAgo } from '@renderer/utils/timeAgo'
import { durationMs, formatCost, formatDuration, runGroupEnd, runTotals } from './runFormat'
import { RUN_STATUS_LABELS, runAttention, statusDotClass } from './runStatusStyle'
import AgentRunMenu from './AgentRunMenu.vue'
import AgentRunWork from './AgentRunWork.vue'
import AgentRunWorkToggle from './AgentRunWorkToggle.vue'

const props = defineProps<{
  /** The panel's slow clock (epoch ms) for relative times and day buckets. */
  relativeNow: number
}>()

const emit = defineEmits<{
  'open-subagent': [payload: { conversationId: string; taskId: string }]
}>()

// One template per value, shared by its inline and column forms.
const [DefineModels, ReuseModels] = createReusableTemplate<{ group: ConversationRunGroup }>()
const [DefineBranch, ReuseBranch] = createReusableTemplate<{ group: ConversationRunGroup }>()

const agentRunsStore = useAgentRunsStore()
const { conversationGroups, needsInputGroups, runningGroups, idleGroups, historyGroups } =
  storeToRefs(agentRunsStore)
const chatStore = useChatStore()
const layoutStore = useLayoutStore()
const settingsStore = useSettingsStore()

// D14: subagents are hidden everywhere when background tasks are off.
const showBackgroundTasks = computed(
  () => settingsStore.get('agents.showBackgroundTasks') as boolean
)

// ── Summary strip ───────────────────────────────────────────────────────────
const stats = computed(() => {
  const totals = runTotals(conversationGroups.value, props.relativeNow)
  return [
    { label: 'Running', value: runningGroups.value.length },
    {
      label: 'Needs input',
      value: needsInputGroups.value.length,
      attention: needsInputGroups.value.length > 0
    },
    { label: 'Conversations today', value: totals.conversationsToday },
    { label: 'Cost today', value: formatCost(totals.costToday) },
    { label: 'Cost this week', value: formatCost(totals.costThisWeek) }
  ]
})

// ── Filter ──────────────────────────────────────────────────────────────────
const activeGroups = computed(() => [
  ...needsInputGroups.value,
  ...runningGroups.value,
  ...idleGroups.value
])

const filteredGroups = computed(() => {
  if (filter.value === 'active') return activeGroups.value
  if (filter.value === 'history') return historyGroups.value
  return conversationGroups.value
})

const filterItems = computed<TabsItem[]>(() => [
  { label: 'All', value: 'all', badge: conversationGroups.value.length },
  { label: 'Active', value: 'active', badge: activeGroups.value.length },
  { label: 'History', value: 'history', badge: historyGroups.value.length }
])

const FILTER_EMPTY: Record<RunFilter, string> = {
  all: 'No agent runs yet',
  active: 'No active runs',
  history: 'No finished runs'
}

// ── Sort and page ───────────────────────────────────────────────────────────
// Sorted here rather than by the table, so a sort key needs no column and
// "Show more" pages the sorted list.
const now = useSharedNowWhile(() => activeGroups.value.length > 0)

const SORT_VALUE: Record<SortId, (group: ConversationRunGroup) => number> = {
  lastActivity: (g) => (g.updatedAt ? Date.parse(g.updatedAt) || 0 : 0),
  cost: (g) => g.costUsd,
  duration: (g) => durationMs(g.startedAt, runGroupEnd(g, now.value)) ?? -1
}

const sortedGroups = computed(() => {
  const value = SORT_VALUE[sort.value.id]
  const dir = sort.value.desc ? -1 : 1
  return [...filteredGroups.value].sort((a, b) => (value(a) - value(b)) * dir)
})

const pageRows = computed(() => sortedGroups.value.slice(0, rowLimit.value))
const hiddenCount = computed(() => Math.max(0, sortedGroups.value.length - rowLimit.value))

const sortLabel = computed(() => SORT_OPTIONS.find((o) => o.id === sort.value.id)?.label)

// Checkbox items keep the menu open, so key and direction can be set in one pass.
const sortMenuItems = computed<DropdownMenuItem[][]>(() => [
  [
    { label: 'Sort by', type: 'label' },
    ...SORT_OPTIONS.map(
      (o): DropdownMenuItem => ({
        label: o.label,
        type: 'checkbox',
        checked: sort.value.id === o.id,
        onSelect: (e: Event) => {
          e.preventDefault()
          sort.value = { ...sort.value, id: o.id }
        }
      })
    )
  ],
  [true, false].map(
    (desc): DropdownMenuItem => ({
      label: desc ? 'Descending' : 'Ascending',
      icon: desc ? 'i-lucide-arrow-down-wide-narrow' : 'i-lucide-arrow-up-narrow-wide',
      type: 'checkbox',
      checked: sort.value.desc === desc,
      onSelect: (e: Event) => {
        e.preventDefault()
        sort.value = { ...sort.value, desc }
      }
    })
  )
])

// ── Columns ─────────────────────────────────────────────────────────────────
const columnChoice = computed<Record<string, boolean>>(
  () => settingsStore.get('agents.tableColumns') ?? {}
)

function asColumn(id: FacetId): boolean {
  return columnChoice.value[id] === true && (id !== 'subagents' || showBackgroundTasks.value)
}

/** Hides a value's inline copy once its own column is showing. */
function inlineClass(id: FacetId): string | undefined {
  return asColumn(id) ? PROMOTED_INLINE : undefined
}

const columnVisibility = computed(() =>
  Object.fromEntries(FACETS.map((f) => [f.id, asColumn(f.id)]))
)

// Mirrors the Streams view's Columns menu; kept open on toggle.
const columnMenuItems = computed<DropdownMenuItem[]>(() => [
  { label: 'Own column when wide', type: 'label' },
  ...FACETS.map(
    (f): DropdownMenuItem => ({
      label: f.label,
      type: 'checkbox',
      checked: columnChoice.value[f.id] === true,
      disabled: f.id === 'subagents' && !showBackgroundTasks.value,
      onUpdateChecked: (checked: boolean) =>
        settingsStore.set('agents.tableColumns', { ...columnChoice.value, [f.id]: checked }),
      onSelect: (e: Event) => e.preventDefault()
    })
  )
])

const RIGHT = 'text-right whitespace-nowrap min-w-24'

const columns: TableColumn<ConversationRunGroup>[] = [
  // Takes all the slack, and never the table's width: long titles truncate.
  { id: 'conversation', header: 'Conversation', meta: { class: { td: 'w-full max-w-0' } } },
  ...FACETS.map(
    (f): TableColumn<ConversationRunGroup> => ({
      id: f.id,
      header: f.label,
      meta: { class: { th: PROMOTED_CELL, td: PROMOTED_CELL } }
    })
  ),
  { id: 'activity', header: 'Activity', meta: { class: { th: RIGHT, td: RIGHT } } },
  { id: 'cost', header: 'Cost', meta: { class: { th: RIGHT, td: RIGHT } } },
  { id: 'actions', header: '', meta: { class: { th: 'w-12', td: 'w-12 align-middle' } } }
]

// ── Rows ────────────────────────────────────────────────────────────────────
function attentionOf(group: ConversationRunGroup): ReturnType<typeof runAttention> {
  return runAttention(
    group.status,
    chatStore.conversationsNeedingInput.includes(group.conversationId)
  )
}

// Expansion is shared with the narrow layout, so a row open there is open here.
const openRows = computed(() =>
  showBackgroundTasks.value
    ? pageRows.value.filter((g) => isRunWorkExpanded(g.conversationId)).map((g) => g.conversationId)
    : []
)

// Wide mode is for looking back, so a row that opened for its live work stays
// open after it ends, showing which subagents finished and which failed.
watchEffect(() => {
  if (!showBackgroundTasks.value) return
  for (const g of pageRows.value) latchRunWorkOpen(g.conversationId)
})

// A collapsed row stays expanded in the table for one exit transition, so its
// sub-row can animate shut before the table unmounts it.
const COLLAPSE_MS = 200
const closingRows = reactive(new Set<string>())
const closingTimers = new Map<string, ReturnType<typeof setTimeout>>()

function settleClosing(id: string): void {
  clearTimeout(closingTimers.get(id))
  closingTimers.delete(id)
  closingRows.delete(id)
}

watch(openRows, (next, prev = []) => {
  const open = new Set(next)
  for (const id of next) settleClosing(id)
  for (const id of prev) {
    if (open.has(id)) continue
    closingRows.add(id)
    closingTimers.set(
      id,
      setTimeout(() => settleClosing(id), COLLAPSE_MS)
    )
  }
})

onBeforeUnmount(() => {
  for (const timer of closingTimers.values()) clearTimeout(timer)
})

const expandedRows = computed<Record<string, boolean>>(() =>
  Object.fromEntries([...openRows.value, ...closingRows].map((id) => [id, true]))
)

// A row click focuses its chat — focus only; never starts or stops a stream (D-PANEL).
function focusConversation(group: ConversationRunGroup): void {
  layoutStore.openConversationPanel(group.conversationId)
}
</script>
