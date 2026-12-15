<template>
  <!-- Wide layout (D1): an analytical view of every conversation's runs. -->
  <div class="flex flex-col gap-3">
    <!-- Summary strip. Today and this week count by local day of last activity. -->
    <dl class="grid grid-cols-6 gap-2">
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
        <!-- Estimates sit apart from reported spend, never summed into it. -->
        <dd
          v-if="stat.note"
          class="text-xs text-muted tabular-nums truncate"
        >
          {{ stat.note }}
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

    <!-- Inline, each value carries an icon in place of its column header. -->
    <DefineTools v-slot="{ group, inline }">
      <UTooltip
        v-if="toolSummary(group)"
        :text="toolSummary(group)!.detail"
      >
        <span
          class="inline-flex items-center gap-1.5 tabular-nums"
          :class="inline ? 'text-xs text-muted' : 'text-default'"
        >
          <UIcon
            v-if="inline"
            name="i-lucide-wrench"
            class="size-3.5 shrink-0"
          />
          {{ toolSummary(group)!.calls }}
          <UBadge
            v-if="toolSummary(group)!.errors > 0"
            :label="String(toolSummary(group)!.errors)"
            color="error"
            variant="subtle"
            size="sm"
          />
        </span>
      </UTooltip>
      <span
        v-else-if="!inline"
        class="text-dimmed"
        >—</span
      >
    </DefineTools>
    <DefineWaiting v-slot="{ group, inline }">
      <UTooltip
        v-if="timeOf(group).waiting !== undefined"
        text="Time waiting on your input"
        :disabled="!inline"
      >
        <span
          class="inline-flex items-center gap-1 tabular-nums"
          :class="[
            group.waitingSince ? 'text-warning' : inline ? 'text-muted' : 'text-default',
            inline && 'text-xs'
          ]"
        >
          <UIcon
            v-if="inline"
            name="i-lucide-hourglass"
            class="size-3.5 shrink-0"
          />
          {{ formatMs(timeOf(group).waiting!) }}
        </span>
      </UTooltip>
      <span
        v-else-if="!inline"
        class="text-dimmed"
        >—</span
      >
    </DefineWaiting>
    <DefineChanges v-slot="{ group, inline }">
      <UTooltip
        v-if="churnSummary(group)"
        :text="churnSummary(group)!.detail"
      >
        <span
          class="inline-flex items-center gap-1.5 tabular-nums"
          :class="inline ? 'text-xs text-muted' : 'text-default'"
        >
          <UIcon
            v-if="inline"
            name="i-lucide-file-diff"
            class="size-3.5 shrink-0"
          />
          <template v-if="churnSummary(group)!.added !== undefined">
            <span class="text-success"
              >+{{ churnSummary(group)!.added!.toLocaleString('en-US') }}</span
            >
            <span class="text-error"
              >−{{ churnSummary(group)!.removed!.toLocaleString('en-US') }}</span
            >
            <span :class="inline ? undefined : 'text-muted'">·</span>
          </template>
          <span :class="inline ? undefined : 'text-muted'">{{
            churnSummary(group)!.files === 1 ? '1 file' : `${churnSummary(group)!.files} files`
          }}</span>
        </span>
      </UTooltip>
      <span
        v-else-if="!inline"
        class="text-dimmed"
        >—</span
      >
    </DefineChanges>

    <div class="flex items-center gap-2">
      <UTabs
        v-model="filter"
        :items="filterItems"
        :content="false"
        color="neutral"
        variant="link"
        size="xs"
        :ui="{ list: 'border-b-0', trigger: 'gap-4' }"
      />
      <div class="ml-auto flex items-center gap-1">
        <UDropdownMenu
          v-if="chatStore.chatGroups.length > 0 || groupFilter !== 'all'"
          :items="groupFilterMenuItems"
          :content="{ align: 'end' }"
          :ui="{ content: 'w-48' }"
        >
          <UButton
            size="xs"
            variant="ghost"
            :color="groupFilter === 'all' ? 'neutral' : 'primary'"
            icon="i-lucide-folder"
            :label="groupFilterLabel"
            trailing-icon="i-lucide-chevron-down"
            data-agents-group-filter
          />
        </UDropdownMenu>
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
           across both lines and carries the status as a top-right chip (the
           bottom-right corner holds a Familiar's agent badge). Line 1: title, plus a pill
           only when it needs attention (D5). Line 2: whatever this row has
           that isn't a column. -->
      <template #conversation-cell="{ row }">
        <UContextMenu
          :items="menuRefs.get(row.original.conversationId)?.menuItems ?? []"
          :modal="false"
          :content="{
            onCloseAutoFocus: (e: Event) =>
              menuRefs.get(row.original.conversationId)?.handleCloseAutoFocus(e)
          }"
        >
          <div class="flex min-w-0 items-center gap-3.5">
            <AgentRunWorkToggle
              v-if="showBackgroundTasks"
              variant="expander"
              :conversation-id="row.original.conversationId"
              class="-ml-1.5 -mr-2"
            />
            <UTooltip :text="RUN_STATUS_LABELS[row.original.status]">
              <UChip
                position="top-right"
                size="sm"
                :ui="{ base: statusDotClass(row.original.status) }"
                class="shrink-0"
              >
                <AgentRunIcon
                  :conversation-id="row.original.conversationId"
                  :agent-icon="row.original.agentIcon"
                  :size="26"
                />
              </UChip>
            </UTooltip>
            <div class="flex min-w-0 flex-1 flex-col gap-0.5">
              <span class="flex min-w-0 items-center gap-2">
                <span class="sr-only">Status: {{ RUN_STATUS_LABELS[row.original.status] }}.</span>
                <UInput
                  v-if="renamingConvId === row.original.conversationId"
                  ref="renameInputRef"
                  v-model="renameDraft"
                  size="xs"
                  aria-label="Rename chat"
                  data-agent-run-rename-input
                  class="min-w-0 flex-1"
                  @click.stop
                  @keydown.enter.prevent="commitRename(row.original)"
                  @keydown.escape.prevent="cancelRename"
                  @blur="commitRename(row.original)"
                />
                <span
                  v-else
                  class="min-w-0 truncate type-item-title text-highlighted"
                >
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
                  v-if="chatGroupOf(row.original.conversationId)"
                  class="shrink-0"
                  :class="inlineClass('group')"
                >
                  <ChatGroupPill :group="chatGroupOf(row.original.conversationId)!" />
                </span>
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
                <!-- Inline, only a run that used tools or waited says so. -->
                <span
                  v-if="row.original.toolCalls"
                  class="shrink-0"
                  :class="inlineClass('tools')"
                >
                  <ReuseTools
                    :group="row.original"
                    inline
                  />
                </span>
                <span
                  v-if="timeOf(row.original).waiting"
                  class="shrink-0"
                  :class="inlineClass('waiting')"
                >
                  <ReuseWaiting
                    :group="row.original"
                    inline
                  />
                </span>
                <span
                  v-if="churnSummary(row.original)?.files"
                  class="shrink-0"
                  :class="inlineClass('changes')"
                >
                  <ReuseChanges
                    :group="row.original"
                    inline
                  />
                </span>
              </span>
            </div>
          </div>
        </UContextMenu>
      </template>

      <template #group-cell="{ row }">
        <ChatGroupPill
          v-if="chatGroupOf(row.original.conversationId)"
          :group="chatGroupOf(row.original.conversationId)!"
        />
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
          <!-- Busy time; wall time (idle gaps included) is in the tooltip. -->
          <UTooltip
            :text="durationDetail(timeOf(row.original))"
            :disabled="!durationDetail(timeOf(row.original))"
          >
            <span class="text-xs text-muted">{{ durationLabel(timeOf(row.original)) }}</span>
          </UTooltip>
        </div>
      </template>

      <template #tools-cell="{ row }">
        <ReuseTools :group="row.original" />
      </template>

      <template #waiting-cell="{ row }">
        <ReuseWaiting :group="row.original" />
      </template>

      <template #changes-cell="{ row }">
        <ReuseChanges :group="row.original" />
      </template>

      <template #tokens-cell="{ row }">
        <UTooltip
          v-if="tokenSummary(row.original)"
          :text="tokenSummary(row.original)!.detail"
        >
          <span class="tabular-nums text-default">{{ tokenSummary(row.original)!.label }}</span>
        </UTooltip>
        <span
          v-else
          class="text-dimmed"
          >—</span
        >
      </template>

      <!-- Reported USD, a marked estimate and credits each keep their own line. -->
      <template #cost-cell="{ row }">
        <UTooltip
          :text="runCostDetail(costOf(row.original))"
          :disabled="!runCostDetail(costOf(row.original))"
          :ui="{ content: 'h-auto max-w-96', text: 'whitespace-pre-line' }"
        >
          <div class="flex flex-col items-end gap-0.5 tabular-nums">
            <span
              v-if="costOf(row.original).reported > 0"
              class="text-default"
              >{{ formatCost(costOf(row.original).reported) }}</span
            >
            <span
              v-if="costOf(row.original).estimated !== undefined"
              class="text-xs text-muted"
              >{{ formatEstimate(costOf(row.original).estimated!) }}</span
            >
            <span
              v-for="credits in costOf(row.original).credits"
              :key="credits.unit"
              class="text-xs text-muted"
              >{{ formatCredits(credits) }}</span
            >
            <span
              v-if="isCostless(costOf(row.original))"
              class="text-dimmed"
              >—</span
            >
          </div>
        </UTooltip>
      </template>

      <template #actions-cell="{ row }">
        <div
          class="flex justify-end"
          @click.stop
        >
          <AgentRunMenu
            :ref="(el) => setMenuRef(row.original.conversationId, el)"
            :group="row.original"
            @rename="startRename(row.original)"
          />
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
type SortId =
  'lastActivity' | 'group' | 'duration' | 'tools' | 'waiting' | 'changes' | 'tokens' | 'cost'

const UNGROUPED_FILTER = '__ungrouped__'
const TABLE_PAGE_SIZE = 25

const SORT_OPTIONS: { id: SortId; label: string }[] = [
  { id: 'lastActivity', label: 'Last activity' },
  { id: 'group', label: 'Group' },
  { id: 'duration', label: 'Duration' },
  { id: 'tools', label: 'Tool calls' },
  { id: 'waiting', label: 'Waiting' },
  { id: 'changes', label: 'Lines changed' },
  { id: 'tokens', label: 'Tokens' },
  { id: 'cost', label: 'Cost' }
]

/** Values a row may or may not have, in the order their columns appear. */
const LABEL_FACETS = [
  { id: 'group', label: 'Group' },
  { id: 'subagents', label: 'Subagents' },
  { id: 'models', label: 'Models' },
  { id: 'branch', label: 'Branch' }
] as const
/** Right-aligned numeric values; their columns sit after Activity. */
const METRIC_FACETS = [
  { id: 'tools', label: 'Tools' },
  { id: 'waiting', label: 'Waiting' },
  { id: 'changes', label: 'Changes' }
] as const
const FACETS = [...LABEL_FACETS, ...METRIC_FACETS]
type FacetId = (typeof FACETS)[number]['id']

// A chosen value gets its own column only from 64rem of panel width (the
// @5xl container size); narrower, it stays on the row's second line.
const PROMOTED_CELL = 'hidden @5xl/agents:table-cell'
const PROMOTED_INLINE = '@5xl/agents:hidden'

// Filter, sort and revealed rows live at module scope, like History's state in
// AgentsPanel, so they survive the panel swapping layouts or re-mounting.
const filter = ref<RunFilter>('all')
const groupFilter = ref<string>('all')
const sort = ref<{ id: SortId; desc: boolean }>({ id: 'lastActivity', desc: true })
const rowLimit = ref(TABLE_PAGE_SIZE)
</script>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  reactive,
  shallowReactive,
  watch,
  watchEffect
} from 'vue'
import { storeToRefs } from 'pinia'
import { createReusableTemplate } from '@vueuse/core'
import type { DropdownMenuItem, TableColumn, TableRow, TabsItem } from '@nuxt/ui'
import type { ConversationRunGroup } from '@shared/agents/run'
import type { ChatGroup } from '@shared/chatDb'
import { useAgentRunsStore } from '@renderer/stores/agentRuns'
import { useChatStore } from '@renderer/stores/chat'
import { useLayoutStore } from '@renderer/stores/layout'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSharedNowWhile } from '@renderer/composables/useSubagentStatus'
import { useRunPricing } from '@renderer/composables/useRunPricing'
import { isRunWorkExpanded, latchRunWorkOpen } from '@renderer/composables/useRunGroupWork'
import { DEFAULT_CHAT_GROUP_ICON } from '@renderer/utils/chatGroupPresentation'
import { fuzzyScore } from '@renderer/utils/fuzzyScore'
import { notifyError } from '@renderer/utils/notifyError'
import { timeAgo } from '@renderer/utils/timeAgo'
import ChatGroupPill from '@renderer/components/chat/ChatGroupPill.vue'
import {
  formatCost,
  formatCredits,
  formatEstimate,
  formatMs,
  formatTokens,
  churnSummary,
  runCost,
  runCostDetail,
  runGroupMatches,
  runTime,
  runTotals,
  type RunCost,
  type RunTime,
  tokenSummary,
  toolSummary,
  totalTokens
} from './runFormat'
import { RUN_STATUS_LABELS, runAttention, statusDotClass } from './runStatusStyle'
import AgentRunIcon from './AgentRunIcon.vue'
import AgentRunMenu from './AgentRunMenu.vue'
import AgentRunWork from './AgentRunWork.vue'
import AgentRunWorkToggle from './AgentRunWorkToggle.vue'

const props = defineProps<{
  /** The panel's slow clock (epoch ms) for relative times and day buckets. */
  relativeNow: number
  /** The panel's search; rows must fuzzy-match it (see `runGroupMatches`). */
  query?: string
}>()

const emit = defineEmits<{
  'open-subagent': [payload: { conversationId: string; taskId: string }]
}>()

// One template per value, shared by its inline and column forms.
const [DefineModels, ReuseModels] = createReusableTemplate<{ group: ConversationRunGroup }>()
const [DefineBranch, ReuseBranch] = createReusableTemplate<{ group: ConversationRunGroup }>()
const [DefineTools, ReuseTools] = createReusableTemplate<{
  group: ConversationRunGroup
  inline?: boolean
}>()
const [DefineWaiting, ReuseWaiting] = createReusableTemplate<{
  group: ConversationRunGroup
  inline?: boolean
}>()

const [DefineChanges, ReuseChanges] = createReusableTemplate<{
  group: ConversationRunGroup
  inline?: boolean
}>()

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
const priceOf = useRunPricing(() => agentRunsStore.runs)

// One cost split per group per render, shared by the cell, strip and sort.
const costs = computed(
  () => new Map(conversationGroups.value.map((g) => [g.conversationId, runCost(g, priceOf)]))
)

function costOf(group: ConversationRunGroup): RunCost {
  return costs.value.get(group.conversationId) ?? runCost(group, priceOf)
}

function isCostless(cost: RunCost): boolean {
  return cost.reported <= 0 && cost.estimated === undefined && !cost.credits.length
}

function estimateNote(usd: number | undefined): string | undefined {
  return usd === undefined ? undefined : `+ ${formatEstimate(usd)}`
}

const stats = computed<
  { label: string; value: string | number; note?: string; attention?: boolean }[]
>(() => {
  const totals = runTotals(conversationGroups.value, props.relativeNow, costOf)
  return [
    { label: 'Running', value: runningGroups.value.length },
    {
      label: 'Needs input',
      value: needsInputGroups.value.length,
      attention: needsInputGroups.value.length > 0
    },
    { label: 'Conversations today', value: totals.conversationsToday },
    {
      label: 'Cost today',
      value: formatCost(totals.costToday),
      note: estimateNote(totals.estimatedToday)
    },
    {
      label: 'Tokens today',
      value: totals.tokensToday === undefined ? '—' : formatTokens(totals.tokensToday)
    },
    {
      label: 'Cost this week',
      value: formatCost(totals.costThisWeek),
      note: estimateNote(totals.estimatedThisWeek)
    }
  ]
})

// ── Chat groups lookup ──────────────────────────────────────────────────────
const convById = computed(() => new Map(chatStore.conversations.map((c) => [c.id, c])))
const groupById = computed(() => new Map(chatStore.chatGroups.map((g) => [g.id, g])))

function chatGroupOf(conversationId: string): ChatGroup | null {
  const gid = convById.value.get(conversationId)?.groupId ?? null
  return gid ? (groupById.value.get(gid) ?? null) : null
}

const activeGroupFilter = computed<string>(() => {
  if (groupFilter.value === 'all' || groupFilter.value === UNGROUPED_FILTER) {
    return groupFilter.value
  }
  return groupById.value.has(groupFilter.value) ? groupFilter.value : 'all'
})

const groupFilterLabel = computed(() => {
  if (activeGroupFilter.value === 'all') return 'Group'
  if (activeGroupFilter.value === UNGROUPED_FILTER) return 'Ungrouped'
  return groupById.value.get(activeGroupFilter.value)?.name ?? 'Group'
})

const groupFilterMenuItems = computed<DropdownMenuItem[][]>(() => [
  [
    { label: 'Filter by group', type: 'label' },
    {
      label: 'All groups',
      type: 'checkbox',
      checked: activeGroupFilter.value === 'all',
      onSelect: () => {
        groupFilter.value = 'all'
      }
    },
    ...chatStore.chatGroups.map((g): DropdownMenuItem => ({
      label: g.iconKind === 'emoji' ? `${g.iconValue} ${g.name}` : g.name,
      icon: g.iconKind === 'lucide' ? g.iconValue || DEFAULT_CHAT_GROUP_ICON : undefined,
      type: 'checkbox',
      checked: activeGroupFilter.value === g.id,
      onSelect: () => {
        groupFilter.value = g.id
      }
    })),
    {
      label: 'Ungrouped',
      icon: 'i-lucide-folder-minus',
      type: 'checkbox',
      checked: activeGroupFilter.value === UNGROUPED_FILTER,
      onSelect: () => {
        groupFilter.value = UNGROUPED_FILTER
      }
    }
  ]
])

// ── Filter ──────────────────────────────────────────────────────────────────
// The panel's search and group filter narrow every tab; the summary tiles above stay on all runs.
function matching(groups: ConversationRunGroup[]): ConversationRunGroup[] {
  let result = groups
  if (activeGroupFilter.value === UNGROUPED_FILTER) {
    result = result.filter((g) => chatGroupOf(g.conversationId) === null)
  } else if (activeGroupFilter.value !== 'all') {
    result = result.filter((g) => chatGroupOf(g.conversationId)?.id === activeGroupFilter.value)
  }
  const q = props.query?.trim()
  if (q) {
    result = result.filter((g) => {
      if (runGroupMatches(q, g)) return true
      const parent = chatGroupOf(g.conversationId)
      return parent ? fuzzyScore(q, parent.name) > 0 : false
    })
  }
  return result
}

const activeGroups = computed(() =>
  matching([...needsInputGroups.value, ...runningGroups.value, ...idleGroups.value])
)
const matchedHistory = computed(() => matching(historyGroups.value))
const matchedAll = computed(() => matching(conversationGroups.value))

const filteredGroups = computed(() => {
  if (filter.value === 'active') return activeGroups.value
  if (filter.value === 'history') return matchedHistory.value
  return matchedAll.value
})

// Counts are quiet subtle badges, so the active tab's underline carries the selection.
function countBadge(count: number): TabsItem['badge'] {
  return { label: String(count), color: 'neutral', variant: 'subtle' }
}

const filterItems = computed<TabsItem[]>(() => [
  { label: 'All', value: 'all', badge: countBadge(matchedAll.value.length) },
  { label: 'Active', value: 'active', badge: countBadge(activeGroups.value.length) },
  { label: 'History', value: 'history', badge: countBadge(matchedHistory.value.length) }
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

const SORT_VALUE: Record<Exclude<SortId, 'group'>, (group: ConversationRunGroup) => number> = {
  lastActivity: (g) => (g.updatedAt ? Date.parse(g.updatedAt) || 0 : 0),
  cost: (g) => {
    const cost = costOf(g)
    return cost.reported + (cost.estimated ?? 0)
  },
  // Runs that report no tokens sort below any that do.
  tokens: (g) => totalTokens(g) ?? -1,
  duration: (g) => durationValue(timeOf(g)) ?? -1,
  tools: (g) => g.toolCalls ?? -1,
  waiting: (g) => timeOf(g).waiting ?? -1,
  changes: (g) => churnSummary(g)?.total ?? -1
}

function timeOf(group: ConversationRunGroup): RunTime {
  return runTime(group, now.value)
}

// Runs from before busy time was tracked fall back to wall time.
function durationValue(time: RunTime): number | undefined {
  return time.busy ?? time.wall
}

function durationLabel(time: RunTime): string {
  const ms = durationValue(time)
  return ms === undefined ? '—' : formatMs(ms)
}

function durationDetail(time: RunTime): string | undefined {
  if (time.busy === undefined || time.wall === undefined) return undefined
  return `Busy ${formatMs(time.busy)}, waits excluded · wall time ${formatMs(time.wall)}`
}

const sortedGroups = computed(() => {
  const dir = sort.value.desc ? -1 : 1
  if (sort.value.id === 'group') {
    return [...filteredGroups.value].sort((a, b) => {
      const ga = chatGroupOf(a.conversationId)
      const gb = chatGroupOf(b.conversationId)
      if (!ga && !gb) return SORT_VALUE.lastActivity(b) - SORT_VALUE.lastActivity(a)
      if (!ga) return 1
      if (!gb) return -1
      const cmp = ga.name.localeCompare(gb.name, undefined, { sensitivity: 'base' })
      if (cmp !== 0) return cmp * dir
      return SORT_VALUE.lastActivity(b) - SORT_VALUE.lastActivity(a)
    })
  }
  const value = SORT_VALUE[sort.value.id]
  return [...filteredGroups.value].sort((a, b) => (value(a) - value(b)) * dir)
})

const pageRows = computed(() => sortedGroups.value.slice(0, rowLimit.value))
const hiddenCount = computed(() => Math.max(0, sortedGroups.value.length - rowLimit.value))

const sortLabel = computed(() => SORT_OPTIONS.find((o) => o.id === sort.value.id)?.label)

// Checkbox items keep the menu open, so key and direction can be set in one pass.
const sortMenuItems = computed<DropdownMenuItem[][]>(() => [
  [
    { label: 'Sort by', type: 'label' },
    ...SORT_OPTIONS.map((o): DropdownMenuItem => ({
      label: o.label,
      type: 'checkbox',
      checked: sort.value.id === o.id,
      onSelect: (e: Event) => {
        e.preventDefault()
        sort.value = { ...sort.value, id: o.id }
      }
    }))
  ],
  [true, false].map((desc): DropdownMenuItem => ({
    label: desc ? 'Descending' : 'Ascending',
    icon: desc ? 'i-lucide-arrow-down-wide-narrow' : 'i-lucide-arrow-up-narrow-wide',
    type: 'checkbox',
    checked: sort.value.desc === desc,
    onSelect: (e: Event) => {
      e.preventDefault()
      sort.value = { ...sort.value, desc }
    }
  }))
])

// ── Columns ─────────────────────────────────────────────────────────────────
const columnChoice = computed<Record<string, boolean>>(
  () => settingsStore.get('agents.tableColumns') ?? {}
)

function asColumn(id: FacetId): boolean {
  if (id === 'group') return columnChoice.value.group !== false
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
  ...FACETS.map((f): DropdownMenuItem => ({
    label: f.label,
    type: 'checkbox',
    checked:
      f.id === 'group' ? columnChoice.value.group !== false : columnChoice.value[f.id] === true,
    disabled: f.id === 'subagents' && !showBackgroundTasks.value,
    onUpdateChecked: (checked: boolean) =>
      settingsStore.set('agents.tableColumns', { ...columnChoice.value, [f.id]: checked }),
    onSelect: (e: Event) => e.preventDefault()
  }))
])

const RIGHT = 'text-right whitespace-nowrap min-w-24'
const RIGHT_NARROW = `text-right whitespace-nowrap min-w-16 ${PROMOTED_CELL}`

const columns: TableColumn<ConversationRunGroup>[] = [
  // Takes all the slack, and never the table's width: long titles truncate.
  { id: 'conversation', header: 'Conversation', meta: { class: { td: 'w-full max-w-0' } } },
  ...LABEL_FACETS.map((f): TableColumn<ConversationRunGroup> => ({
    id: f.id,
    header: f.label,
    meta: { class: { th: PROMOTED_CELL, td: PROMOTED_CELL } }
  })),
  { id: 'activity', header: 'Activity', meta: { class: { th: RIGHT, td: RIGHT } } },
  ...METRIC_FACETS.map((f): TableColumn<ConversationRunGroup> => ({
    id: f.id,
    header: f.label,
    meta: { class: { th: RIGHT_NARROW, td: RIGHT_NARROW } }
  })),
  { id: 'tokens', header: 'Tokens', meta: { class: { th: RIGHT, td: RIGHT } } },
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
// Grouped chats co-dock via openConversationInGroup.
async function focusConversation(group: ConversationRunGroup): Promise<void> {
  if (renamingConvId.value === group.conversationId) return
  const parent = chatGroupOf(group.conversationId)
  if (parent) {
    try {
      await layoutStore.openConversationInGroup(group.conversationId, parent.id)
    } catch (e) {
      notifyError({ title: "Couldn't open chat", error: e })
    }
    return
  }
  await layoutStore.showConversationPanel(group.conversationId)
}

// Inline chat rename: persists via chatStore.renameConversation (sets titleManuallySet = true).
interface AgentRunMenuExposed {
  menuItems: DropdownMenuItem[][]
  handleCloseAutoFocus: (e: Event) => void
}
const menuRefs = shallowReactive(new Map<string, AgentRunMenuExposed>())

function setMenuRef(conversationId: string, el: unknown): void {
  if (el && typeof el === 'object' && 'menuItems' in el) {
    menuRefs.set(conversationId, el as AgentRunMenuExposed)
  } else {
    menuRefs.delete(conversationId)
  }
}

const renamingConvId = ref<string | null>(null)
const renameDraft = ref('')
const renameInputRef = ref<
  { inputRef?: HTMLInputElement }[] | { inputRef?: HTMLInputElement } | null
>(null)

function startRename(group: ConversationRunGroup): void {
  renamingConvId.value = group.conversationId
  renameDraft.value = group.title
  void nextTick(() => {
    setTimeout(() => {
      const target = Array.isArray(renameInputRef.value)
        ? renameInputRef.value[0]
        : renameInputRef.value
      target?.inputRef?.focus()
      target?.inputRef?.select()
    }, 0)
  })
}

function cancelRename(): void {
  renamingConvId.value = null
  renameDraft.value = ''
}

async function commitRename(group: ConversationRunGroup): Promise<void> {
  if (renamingConvId.value !== group.conversationId) return
  const next = renameDraft.value.trim()
  renamingConvId.value = null
  renameDraft.value = ''
  if (!next || next === group.title) return
  try {
    await chatStore.renameConversation(group.conversationId, next)
  } catch (e) {
    notifyError({ title: "Couldn't rename chat", error: e })
  }
}
</script>
