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
      />
      <span class="type-item-title text-highlighted truncate flex-1">
        {{ goalLabel(selected) }}
      </span>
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
      <p
        v-if="selected.summary"
        class="mt-3 text-sm text-default whitespace-pre-wrap break-words"
      >
        {{ selected.summary }}
      </p>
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
          <span class="type-supporting text-dimmed tabular-nums">{{ events.length }}</span>
          <UButton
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
        </li>
      </ol>
    </UCard>
  </div>

  <PanelEmpty
    v-else-if="!familiar.runs.length"
    icon="i-lucide-activity"
    :title="`${familiar.name} hasn't run yet`"
    description="Assign a card from the board, or use Familiar: Run now… in the command palette."
  />

  <!-- Every run, newest first -->
  <div
    v-else
    class="p-3"
  >
    <UTable
      :data="familiar.runs"
      :columns="columns"
      :get-row-id="getRowId"
      sticky="header"
      :ui="{
        root: 'rounded-lg ring ring-default',
        base: 'min-w-full table-fixed',
        th: 'py-1.5 px-2',
        td: 'py-1.5 px-2 cursor-pointer'
      }"
      class="text-sm"
      @select="onSelect"
    >
      <template #state-cell="{ row }">
        <UTooltip :text="familiarRunBadge(row.original).label">
          <UIcon
            :name="familiarRunBadge(row.original).icon"
            :class="['size-4', BADGE_COLOR_CLASS[familiarRunBadge(row.original).color]]"
          />
        </UTooltip>
      </template>
      <template #goal-cell="{ row }">
        <p class="truncate text-default">{{ goalLabel(row.original) }}</p>
        <p class="truncate type-supporting text-muted">
          {{ mandateName(row.original.mandateId) }} · {{ TRIGGER_LABEL[row.original.trigger] }}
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
      </template>
      <template #cost-cell="{ row }">
        <span class="tabular-nums text-muted">{{ formatCostCompact(row.original.costUsd) }}</span>
      </template>
      <template #when-cell="{ row }">
        <span class="text-muted">{{ timeAgo(row.original.createdAt) }}</span>
      </template>
    </UTable>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { TableColumn, TableRow } from '@nuxt/ui'
import { runAgentLabel, runRouteLabel, type Run, type RunEvent } from '@shared/familiar/types'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useFamiliarActions } from '@renderer/composables/useFamiliarActions'
import { useKanbanCardActions } from '@renderer/composables/useKanbanCardActions'
import { BADGE_COLOR_CLASS, familiarRunBadge } from '@renderer/composables/useCardWorktree'
import { formatCost, formatCostCompact } from '@renderer/components/agents/runFormat'
import { timeAgo } from '@renderer/utils/timeAgo'
import { notifyError } from '@renderer/utils/notifyError'
import PanelEmpty from '../_shared/PanelEmpty.vue'
import { describeRunEvent, RUN_BILLING_LABEL, TRIGGER_LABEL } from './familiarFormat'
import { useFamiliarLabels } from './useFamiliarLabels'
import FamiliarRunBranch from './FamiliarRunBranch.vue'

const CARD_UI = { header: 'px-3 py-2 sm:px-3', body: 'p-3 sm:p-3' }

const familiar = useFamiliarStore()
const actions = useFamiliarActions()
const { openInBoard } = useKanbanCardActions()
const { goalLabel, mandateName } = useFamiliarLabels()

const columns: TableColumn<Run>[] = [
  { id: 'state', header: '', meta: { class: { th: 'w-8', td: 'w-8' } } },
  { id: 'goal', header: 'Goal' },
  { id: 'cost', header: 'Cost', meta: { class: { th: 'w-20', td: 'w-20' } } },
  { id: 'when', header: 'Started', meta: { class: { th: 'w-24', td: 'w-24' } } }
]

const selected = computed(() =>
  familiar.selectedRunId ? familiar.runs.find((r) => r.id === familiar.selectedRunId) : undefined
)

/** Resume and Discard apply where the inbox offers them: main decides which runs stopped short. */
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
    { label: 'Mandate', value: mandateName(run.mandateId) },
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

const events = ref<RunEvent[]>([])
const eventsLoading = ref(false)

const timeline = computed(() =>
  events.value.map((e) => ({
    seq: e.seq,
    time: new Date(e.at).toLocaleTimeString(),
    line: describeRunEvent(e.event)
  }))
)

async function loadEvents(): Promise<void> {
  const runId = familiar.selectedRunId
  if (!runId) return
  eventsLoading.value = true
  try {
    const next = await familiar.runEvents(runId)
    if (familiar.selectedRunId === runId) events.value = next
  } catch (error) {
    notifyError({
      title: "Couldn't load the run's timeline",
      error,
      description: 'Familiar may have just stopped. Refresh the timeline to try again.'
    })
  } finally {
    eventsLoading.value = false
  }
}

// A new run, or the shown run moving on, re-reads its events.
watch(
  () => [familiar.selectedRunId, selected.value?.state, selected.value?.costUsd] as const,
  (next, prev) => {
    if (next[0] !== prev?.[0]) events.value = []
    void loadEvents()
  },
  { immediate: true }
)

const getRowId = (run: Run): string => run.id

function onSelect(_e: Event, row: TableRow<Run>): void {
  familiar.showRun(row.original.id)
}
</script>
