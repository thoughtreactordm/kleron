<template>
  <!-- One run: details, recovery record and its event timeline -->
  <div
    v-if="selected"
    class="p-3 space-y-3"
  >
    <div class="flex items-center gap-2">
      <UButton
        icon="i-lucide-arrow-left"
        label="Runs"
        color="neutral"
        variant="ghost"
        size="xs"
        @click="familiar.selectedRunId = null"
      />
      <UBadge
        :icon="familiarRunBadge(selected).icon"
        :label="familiarRunBadge(selected).label"
        :color="familiarRunBadge(selected).color"
        variant="subtle"
        size="sm"
        :ui="{ leadingIcon: familiarRunBadge(selected).spin ? 'animate-spin' : '' }"
      />
      <span class="type-item-title text-highlighted truncate flex-1">
        {{ goalLabel(selected) }}
      </span>
      <UButton
        v-if="steerable"
        icon="i-lucide-message-square-share"
        label="Steer…"
        color="neutral"
        variant="ghost"
        size="xs"
        @click="familiar.tellFamiliar({ runId: selected.id })"
      />
      <UButton
        v-if="selected.goalRef"
        icon="i-lucide-square-kanban"
        label="Card"
        color="neutral"
        variant="ghost"
        size="xs"
        @click="openInBoard(selected.goalRef)"
      />
    </div>

    <UCard
      variant="outline"
      :ui="CARD_UI"
    >
      <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        <template
          v-for="row in detailRows"
          :key="row.label"
        >
          <dt class="text-muted">{{ row.label }}</dt>
          <dd
            class="min-w-0 truncate text-default"
            :class="row.mono && 'font-mono text-xs leading-5'"
            :title="row.value"
          >
            {{ row.value }}
          </dd>
        </template>
      </dl>
      <FamiliarMarkdown
        v-if="selected.summary"
        :text="selected.summary"
        :run-id="selected.id"
        class="chat-markdown mt-3 text-sm text-default break-words"
      />
    </UCard>

    <FamiliarRunBranch :run="selected" />

    <UCard
      v-if="selected.recovery"
      variant="outline"
      :ui="CARD_UI"
    >
      <template #header>
        <div class="flex items-center gap-2">
          <p class="type-section-label text-muted flex-1">Recovery record</p>
          <template v-if="stopped">
            <UButton
              label="Discard"
              icon="i-lucide-trash-2"
              color="error"
              variant="outline"
              size="xs"
              :disabled="actions.isBusy(`run:${selected.id}`)"
              @click="actions.discardRun(selected)"
            />
            <UButton
              label="Resume"
              icon="i-lucide-play"
              size="xs"
              :loading="actions.isBusy(`run:${selected.id}`)"
              @click="actions.resumeRun(selected)"
            />
          </template>
        </div>
      </template>
      <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        <template
          v-for="row in recoveryRows"
          :key="row.label"
        >
          <dt class="text-muted">{{ row.label }}</dt>
          <dd
            class="min-w-0 break-words text-default"
            :class="row.mono && 'font-mono text-xs leading-5'"
          >
            {{ row.value }}
          </dd>
        </template>
        <template v-if="selected.recovery.resumedBy">
          <dt class="text-muted">Resumed by</dt>
          <dd>
            <UButton
              :label="selected.recovery.resumedBy"
              color="neutral"
              variant="link"
              size="xs"
              class="p-0 font-mono"
              @click="familiar.showRun(selected.recovery.resumedBy)"
            />
          </dd>
        </template>
      </dl>
    </UCard>

    <UCard
      variant="outline"
      :ui="CARD_UI"
    >
      <template #header>
        <div class="flex items-center gap-2">
          <p class="type-section-label text-muted flex-1">Timeline</p>
          <UButton
            v-if="held.length"
            :label="`${held.length} new`"
            icon="i-lucide-arrow-up"
            color="primary"
            variant="soft"
            size="xs"
            @click="showHeld"
          />
          <span class="type-supporting text-dimmed tabular-nums">{{ events.length }}</span>
          <USwitch
            v-if="isRunning"
            v-model="live"
            label="Live"
            size="xs"
          />
          <UButton
            v-else
            icon="i-lucide-refresh-cw"
            color="neutral"
            variant="ghost"
            size="xs"
            aria-label="Refresh timeline"
            :loading="eventsLoading"
            @click="loadEvents"
          />
        </div>
      </template>
      <p
        v-if="!events.length"
        class="type-supporting text-dimmed"
      >
        {{ eventsLoading ? 'Loading…' : 'No events recorded.' }}
      </p>
      <ol
        v-else
        class="space-y-1"
      >
        <li
          v-for="event in timeline"
          :key="event.seq"
          class="flex items-start gap-2 text-xs"
        >
          <span class="shrink-0 font-mono text-dimmed tabular-nums leading-5">{{
            event.time
          }}</span>
          <ChatToolCard
            v-if="event.tool"
            :tool-use="event.tool.toolUse"
            :result="event.tool.result"
            :streaming="isRunning"
            class="min-w-0 flex-1"
          />
          <template v-else>
            <UBadge
              :label="event.line.kind"
              :color="event.line.error ? 'error' : event.line.familiar ? 'warning' : 'neutral'"
              variant="subtle"
              size="sm"
              class="shrink-0"
            />
            <span class="min-w-0 text-default break-words line-clamp-2 leading-5">
              {{ event.line.detail }}
            </span>
          </template>
        </li>
      </ol>
    </UCard>
  </div>

  <!-- Owned workstreams and schedules first, then every run newest first, a chain's runs under it -->
  <div
    v-else
    class="p-3 space-y-3"
  >
    <FamiliarChains />
    <FamiliarSchedules />

    <PanelEmpty
      v-if="!familiar.runs.length"
      icon="i-lucide-activity"
      :title="`${familiar.name} hasn't run yet`"
      description="Assign a card or a workstream from the board, or use Familiar: Run now… in the command palette."
    />

    <UTable
      v-else
      v-model:expanded="expanded"
      :data="familiar.runs"
      :columns="columns"
      :get-row-id="getRowId"
      :grouping="GROUPING"
      :grouping-options="GROUPING_OPTIONS"
      :expanded-options="expandedOptions"
      sticky="header"
      :ui="{
        root: 'rounded-lg ring ring-default',
        base: 'min-w-full table-fixed',
        th: 'py-1.5 px-2',
        td: 'py-1.5 px-2 cursor-pointer empty:p-0'
      }"
      class="text-sm"
      @select="onSelect"
    >
      <template #state-cell="{ row }">
        <UIcon
          v-if="chainOfRow(row)"
          :name="row.getIsExpanded() ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
          class="size-4 text-muted"
        />
        <UTooltip
          v-else
          :text="familiarRunBadge(row.original).label"
        >
          <UIcon
            :name="familiarRunBadge(row.original).icon"
            :class="[
              'size-4',
              BADGE_COLOR_CLASS[familiarRunBadge(row.original).color],
              familiarRunBadge(row.original).spin && 'animate-spin'
            ]"
          />
        </UTooltip>
      </template>
      <template #goal-cell="{ row }">
        <template v-if="chainOfRow(row)">
          <p class="flex min-w-0 items-center gap-1 text-default">
            <UIcon
              name="i-lucide-link"
              class="size-3.5 shrink-0 text-muted"
            />
            <span class="truncate">{{ chainLabel(row) }}</span>
          </p>
          <p class="truncate type-supporting text-muted">
            {{ chainDetail(row) }}
          </p>
        </template>
        <div
          v-else
          :class="row.depth > 0 && 'pl-4'"
        >
          <p class="truncate text-default">{{ goalLabel(row.original) }}</p>
          <p class="truncate type-supporting text-muted">
            {{ accessName(row.original.accessId) }} · {{ TRIGGER_LABEL[row.original.trigger] }}
            <template v-if="row.original.recovery && runRouteLabel(row.original.recovery)">
              · {{ runRouteLabel(row.original.recovery) }}
            </template>
            <template v-else-if="row.original.recovery && runAgentLabel(row.original.recovery)">
              · {{ runAgentLabel(row.original.recovery) }}
            </template>
            <template v-if="row.original.recovery?.billing === 'api'">
              · {{ RUN_BILLING_LABEL.api }}
            </template>
          </p>
        </div>
      </template>
      <template #cost-cell="{ row }">
        <span class="tabular-nums text-muted">{{
          formatCostCompact(
            chainOfRow(row)
              ? row.getLeafRows().reduce((sum, leaf) => sum + leaf.original.costUsd, 0)
              : row.original.costUsd
          )
        }}</span>
      </template>
      <template #when-cell="{ row }">
        <span class="text-muted">{{
          timeAgo(chainById.get(chainOfRow(row) ?? '')?.createdAt ?? row.original.createdAt)
        }}</span>
      </template>
    </UTable>
  </div>
</template>

<script setup lang="ts">
import { computed, provide, ref, watch } from 'vue'
import type { TableColumn, TableRow } from '@nuxt/ui'
import { getGroupedRowModel, type ExpandedState, type Row } from '@tanstack/vue-table'
import { runAgentLabel, runRouteLabel, type Run, type RunEvent } from '@shared/familiar/types'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useFamiliarActions } from '@renderer/composables/useFamiliarActions'
import { useKanbanCardActions } from '@renderer/composables/useKanbanCardActions'
import { BADGE_COLOR_CLASS, familiarRunBadge } from '@renderer/composables/useCardWorktree'
import { formatCost, formatCostCompact } from '@renderer/components/agents/runFormat'
import { timeAgo } from '@renderer/utils/timeAgo'
import { notifyError } from '@renderer/utils/notifyError'
import { useSettingsStore } from '@renderer/stores/settings'
import { swallowTransient } from '@shared/errorStrategy'
import { FILE_ROOTS_KEY } from '@renderer/composables/chatFileRoots'
import ChatToolCard from '@renderer/components/chat/ChatToolCard.vue'
import PanelEmpty from '../_shared/PanelEmpty.vue'
import {
  activityToolParts,
  chainBadge,
  describeRunEvent,
  isSteerable,
  RUN_BILLING_LABEL,
  TRIGGER_LABEL
} from './familiarFormat'
import { useFamiliarLabels } from './useFamiliarLabels'
import FamiliarChains from './FamiliarChains.vue'
import FamiliarSchedules from './FamiliarSchedules.vue'
import FamiliarRunBranch from './FamiliarRunBranch.vue'
import FamiliarMarkdown from './FamiliarMarkdown.vue'

const CARD_UI = { header: 'px-3 py-2 sm:px-3', body: 'p-3 sm:p-3' }

const familiar = useFamiliarStore()
const settingsStore = useSettingsStore()
const actions = useFamiliarActions()
const { openInBoard } = useKanbanCardActions()
const { goalLabel, accessName } = useFamiliarLabels()

/** A step or land run groups under its chain; any other run is a group of one, keyed by itself. */
const groupKey = (run: Run): string => run.recovery?.chain?.chainId ?? run.id

const columns: TableColumn<Run>[] = [
  { id: 'group', accessorFn: groupKey },
  { id: 'state', header: '', meta: { class: { th: 'w-8', td: 'w-8' } } },
  { id: 'goal', header: 'Goal' },
  { id: 'cost', header: 'Cost', meta: { class: { th: 'w-20', td: 'w-20' } } },
  { id: 'when', header: 'Started', meta: { class: { th: 'w-24', td: 'w-24' } } }
]

const selected = computed(() =>
  familiar.selectedRunId ? familiar.runs.find((r) => r.id === familiar.selectedRunId) : undefined
)

/** Resume and Discard apply where the inbox offers them: main decides which runs stopped short. */
const steerable = computed(() => !!selected.value && isSteerable(selected.value))
const stopped = computed(() =>
  familiar.inbox.some((item) => item.kind === 'run' && item.run.id === selected.value?.id)
)

/** A routed run's profile, tier and confidence, or why it fell back (WS31-27). */
function routeDetail(route: NonNullable<NonNullable<Run['recovery']>['route']>): string {
  if (route.fellBack) return `${route.profile}: fell back (${route.fellBack})`
  const parts = [route.profile, route.tier, route.model]
  if (route.confidence !== undefined) parts.push(`confidence ${route.confidence.toFixed(2)}`)
  if (route.escalatedFrom) parts.push(`escalated from ${route.escalatedFrom}`)
  return parts.filter(Boolean).join(' · ')
}

const when = (at: number | null): string => (at ? new Date(at).toLocaleString() : '—')

const detailRows = computed(() => {
  const run = selected.value
  if (!run) return []
  return [
    { label: 'Project access', value: accessName(run.accessId) },
    { label: 'Trigger', value: TRIGGER_LABEL[run.trigger] },
    ...(run.job
      ? [
          {
            label: 'Upkeep',
            value: run.job.catchUp ? `${run.job.title} (catch-up)` : run.job.title
          }
        ]
      : []),
    ...(run.recovery?.agentId
      ? [{ label: 'Model', value: runAgentLabel(run.recovery) ?? run.recovery.agentId }]
      : []),
    ...(run.recovery?.route ? [{ label: 'Route', value: routeDetail(run.recovery.route) }] : []),
    { label: 'Cost', value: formatCost(run.costUsd) },
    ...(run.recovery?.billing
      ? [{ label: 'Billed to', value: RUN_BILLING_LABEL[run.recovery.billing] }]
      : []),
    { label: 'Queued', value: when(run.createdAt) },
    { label: 'Started', value: when(run.startedAt) },
    { label: 'Finished', value: when(run.finishedAt) },
    ...(run.worktree ? [{ label: 'Worktree', value: run.worktree, mono: true }] : [])
  ]
})

const recoveryRows = computed(() => {
  const r = selected.value?.recovery
  if (!r) return []
  const rows: { label: string; value: string; mono?: boolean }[] = []
  const add = (label: string, value: string | undefined, mono = false): void => {
    if (value) rows.push({ label, value, mono })
  }
  add('Stop reason', r.stopReason)
  add('Stage', r.stage)
  add('Resolution', r.resolution)
  add('Branch', r.branch, true)
  add('Base', r.base?.slice(0, 10), true)
  add('Commits', r.commits?.map((c) => c.slice(0, 10)).join(', '), true)
  add('Uncommitted', r.dirtyFiles?.join(', '), true)
  add('Executor', [r.executor, r.sessionId].filter(Boolean).join(' · '), true)
  add('Agent', r.agentId, true)
  add('Notes', r.notes?.join(' · '))
  return rows
})

// ── Timeline (run_events) ──────────────────────────────────────────────────
// Newest first (S1). The full read seeds it; after that the `events` topic
// names a run's newest write and only what is past ours is read (S2). With
// Live off, new lines wait behind "N new" until shown. A tool call's row is
// rewritten when its result lands (S3), so it updates where it already is.

// A run's tool paths are in the Familiar worktree, not the open project.
provide(FILE_ROOTS_KEY, () => [selected.value?.worktree ?? undefined])

/** Shown, oldest first. */
const events = ref<RunEvent[]>([])
/** Arrived while Live was off, oldest first. */
const held = ref<RunEvent[]>([])
const eventsLoading = ref(false)
const live = ref(true)

const isRunning = computed(() => selected.value?.state === 'running')
/** Only a running run pauses; a finished one shows whatever still lands. */
const following = computed(() => live.value || !isRunning.value)

const timeline = computed(() =>
  events.value
    .map((e) => ({
      seq: e.seq,
      time: new Date(e.at).toLocaleTimeString(),
      tool: activityToolParts(e.event),
      line: describeRunEvent(e.event)
    }))
    .reverse()
)

/** Bumped on every reset, so a read for an earlier run or an older full read lands nowhere. */
let generation = 0
let fetching = false
let fetchAgain = false
/** The newest write read: a row's `rev`, which an update moves past its `seq`. */
let lastSeq = 0

const newestSeq = (): number =>
  familiar.selectedRunId ? (familiar.eventSeqs[familiar.selectedRunId] ?? 0) : 0

/** Swap in a rewritten row where it is; false when the list doesn't hold it. */
function replaceRow(list: typeof events, row: RunEvent): boolean {
  if (!list.value.some((e) => e.seq === row.seq)) return false
  list.value = list.value.map((e) => (e.seq === row.seq ? row : e))
  return true
}

/**
 * Add what is past ours, live or held; a rewritten row updates in place. A
 * full read racing an incremental one can't double a line.
 */
function take(next: RunEvent[]): void {
  const fresh: RunEvent[] = []
  for (const row of next) {
    if (row.rev <= lastSeq) continue
    if (!replaceRow(events, row) && !replaceRow(held, row)) fresh.push(row)
  }
  lastSeq = Math.max(lastSeq, ...next.map((e) => e.rev))
  if (!fresh.length) return
  if (following.value) events.value = [...events.value, ...fresh]
  else held.value = [...held.value, ...fresh]
}

function showHeld(): void {
  events.value = [...events.value, ...held.value]
  held.value = []
}

async function loadEvents(): Promise<void> {
  const runId = familiar.selectedRunId
  if (!runId) return
  const gen = ++generation
  eventsLoading.value = true
  try {
    const next = await familiar.runEvents(runId)
    if (gen !== generation) return
    events.value = next
    held.value = []
    lastSeq = Math.max(0, ...next.map((e) => e.rev))
    if (newestSeq() > lastSeq) void fetchNewEvents()
  } catch (error) {
    notifyError({
      title: "Couldn't load the run's timeline",
      error,
      description: 'Familiar may have just stopped. Refresh the timeline to try again.'
    })
  } finally {
    if (gen === generation) eventsLoading.value = false
  }
}

/** One incremental read at a time; a seq arriving mid-read reads again after it. */
async function fetchNewEvents(): Promise<void> {
  const runId = familiar.selectedRunId
  if (!runId) return
  if (fetching) {
    fetchAgain = true
    return
  }
  fetching = true
  const gen = generation
  try {
    const next = await familiar
      .runEvents(runId, { afterSeq: lastSeq })
      .catch(swallowTransient([] as RunEvent[], 'familiar: timeline events'))
    if (gen === generation) take(next)
  } finally {
    fetching = false
  }
  if (fetchAgain) {
    fetchAgain = false
    if (newestSeq() > lastSeq) void fetchNewEvents()
  }
}

// A new run starts from a full read, with Live at its default.
watch(
  () => familiar.selectedRunId,
  () => {
    generation++
    events.value = []
    held.value = []
    lastSeq = 0
    eventsLoading.value = false
    live.value = settingsStore.get('familiar.timeline.liveDefault') as boolean
    void loadEvents()
  },
  { immediate: true }
)

watch(newestSeq, (seq) => {
  if (seq > lastSeq) void fetchNewEvents()
})

// Live back on, or the run finishing, shows what was held.
watch(following, (on) => {
  if (on && held.value.length) showHeld()
})

const getRowId = (run: Run): string => run.id

// ── Chain groups ─────────────────────────────────────────────────────────────

const GROUPING = ['group']
const GROUPING_OPTIONS = {
  groupedColumnMode: 'remove' as const,
  getGroupedRowModel: getGroupedRowModel()
}

/** Chain groups start open; toggling one turns this into a per-row record. */
const expanded = ref<ExpandedState>(true)

const expandedOptions = {
  getRowCanExpand: (row: Row<Run>): boolean => !!chainOfRow(row),
  // Only a chain's group opens: any other group is one run, already shown as its row.
  getIsRowExpanded: (row: Row<Run>): boolean =>
    !!chainOfRow(row) && (expanded.value === true || !!expanded.value[row.id])
}

const chainById = computed(() => new Map(familiar.chains.map((c) => [c.id, c])))

/** The chain a group row stands for; undefined for a run's own row. */
function chainOfRow(row: Row<Run>): string | undefined {
  return row.getIsGrouped() ? row.original.recovery?.chain?.chainId : undefined
}

/** "WS31 · familiar/ws31-2", or just "Chain" for one older than the store keeps. */
function chainLabel(row: Row<Run>): string {
  const chain = chainById.value.get(chainOfRow(row) ?? '')
  const tag = familiar.ownerships.find((o) => o.id === chain?.ownershipId)?.workstream
  return chain && tag ? `${tag} · ${chain.phaseBranch}` : 'Chain'
}

function chainDetail(row: Row<Run>): string {
  const chain = chainById.value.get(chainOfRow(row) ?? '')
  const n = row.getLeafRows().length
  return [chain?.phaseBranch, `${n} ${n === 1 ? 'run' : 'runs'}`, chain && chainBadge(chain).label]
    .filter(Boolean)
    .join(' · ')
}

function onSelect(_e: Event, row: TableRow<Run>): void {
  if (chainOfRow(row)) row.toggleExpanded()
  else familiar.showRun(row.original.id)
}
</script>
