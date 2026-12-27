<template>
  <div
    class="group rounded-md px-2.5 py-2 flex flex-col gap-1 transition-colors"
    :class="
      selected && !slim
        ? 'bg-elevated ring-1 ring-inset ring-default'
        : 'hover:bg-elevated/60 focus-within:bg-elevated/60'
    "
    :data-run-id="run.id"
  >
    <!-- Line 1: calm status dot, primary title (card title or folder), duration, stop -->
    <div class="flex items-center gap-2 min-w-0">
      <button
        type="button"
        class="flex flex-1 min-w-0 items-center gap-2 rounded-sm text-left cursor-pointer focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primary"
        :aria-current="selected && !slim ? 'true' : undefined"
        :title="slim ? 'Open check run details' : undefined"
        @click="emit('select', run.id)"
      >
        <span
          class="size-1.5 rounded-full shrink-0"
          :class="statusDotClass"
        />
        <span class="flex-1 min-w-0 type-item-title text-highlighted truncate">
          {{ primaryTitle }}
        </span>
      </button>

      <span class="shrink-0 text-xs tabular-nums text-dimmed">
        {{ elapsedText }}
      </span>

      <UDropdownMenu
        v-if="inFlight && canKickBack"
        :items="cancelMenuItems"
        :content="{ align: 'end' }"
      >
        <UButton
          icon="i-tabler-player-stop"
          size="2xs"
          color="neutral"
          variant="ghost"
          aria-label="Cancel check run"
          :disabled="cancelling"
          @click.stop
        />
      </UDropdownMenu>
      <UButton
        v-else-if="inFlight"
        icon="i-tabler-player-stop"
        size="2xs"
        color="neutral"
        variant="ghost"
        aria-label="Cancel check run"
        :disabled="cancelling"
        @click.stop="emit('cancel', run)"
      />
      <UIcon
        v-else-if="slim"
        name="i-tabler-arrow-up-right"
        class="size-3.5 shrink-0 text-dimmed opacity-0 group-hover:opacity-100 transition-opacity"
        aria-hidden="true"
      />
    </div>

    <!-- In-flight progress bar & active check label -->
    <template v-if="inFlight">
      <div class="pl-3.5 space-y-1">
        <div class="h-1 w-full overflow-hidden rounded-full bg-default">
          <div
            class="h-full rounded-full transition-all duration-300"
            :class="failedCount > 0 ? 'bg-error' : 'bg-info'"
            :style="{ width: `${progressPct}%` }"
          />
        </div>
        <div class="flex items-center gap-1.5 text-xs text-muted min-w-0">
          <span class="truncate">{{ activeCheckLabel }}</span>
          <span
            class="text-dimmed"
            aria-hidden="true"
          >
            ·
          </span>
          <span class="shrink-0 tabular-nums text-dimmed">
            {{ settledCount }}/{{ run.checks.length }}
          </span>
        </div>
      </div>
    </template>

    <!-- Settled metadata line -->
    <div
      v-else
      class="flex items-center gap-1.5 pl-3.5 text-xs text-muted min-w-0"
    >
      <span
        class="shrink-0"
        :class="failedCount > 0 ? 'text-error' : ''"
      >
        {{ summaryText }}
      </span>
      <span
        class="text-dimmed"
        aria-hidden="true"
      >
        ·
      </span>
      <span class="truncate text-dimmed">{{ secondaryMeta }}</span>
      <span class="ml-auto shrink-0 tabular-nums text-dimmed">
        {{ timestampText }}
      </span>
    </div>

    <!-- Slim mode: compact per-check breakdown so each run is glanceable without expanding -->
    <div
      v-if="slim && run.checks.length > 0"
      class="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 pl-3.5 pt-0.5 text-xs text-muted"
      data-slim-checks
    >
      <span
        v-for="chk in run.checks"
        :key="chk.name"
        class="inline-flex items-center gap-1"
      >
        <span
          class="size-1.5 rounded-full shrink-0"
          :class="checkDotClass(chk.status)"
        />
        <span :class="chk.status === 'running' ? 'text-highlighted' : ''">
          {{ chk.name }}
        </span>
        <span
          v-if="(chk.failureCount ?? 0) > 0"
          class="tabular-nums text-error"
        >
          ({{ chk.failureCount }})
        </span>
        <span
          v-else-if="chk.durationMs !== undefined && !inFlight"
          class="tabular-nums text-dimmed"
        >
          {{ formatDuration(chk.durationMs) }}
        </span>
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import { isFailedResult, type CheckResultStatus, type CheckRunSummary } from '@shared/checks'
import { isInFlightStatus } from '@renderer/stores/checks'
import {
  folderName,
  formatDuration,
  formatRunElapsed,
  formatTimestamp,
  passFailSummary,
  triggerLabel
} from './checksFormat'

const props = defineProps<{
  run: CheckRunSummary
  selected: boolean
  nowMs: number
  slim?: boolean
  cardTitle?: string | null
  canKickBack?: boolean
  cancelling?: boolean
}>()

const emit = defineEmits<{
  select: [runId: string]
  cancel: [run: CheckRunSummary, kickBack?: boolean]
  'open-card': [cardId: string]
}>()

const inFlight = computed(() => isInFlightStatus(props.run.status))
const folderLabel = computed(() => folderName(props.run.dir))
const primaryTitle = computed(() => props.cardTitle || props.run.cardId || folderLabel.value)
const elapsedText = computed(() => formatRunElapsed(props.run, props.nowMs))
const failedCount = computed(() => props.run.checks.filter(isFailedResult).length)
const summaryText = computed(() => passFailSummary(props.run.checks))
const triggerText = computed(() => triggerLabel(props.run.trigger))
const timestampText = computed(() => formatTimestamp(props.run.startedAt, props.nowMs))

const secondaryMeta = computed(() =>
  props.run.cardId ? `${folderLabel.value} · ${triggerText.value}` : triggerText.value
)

const settledCount = computed(
  () => props.run.checks.filter((c) => c.status !== 'pending' && c.status !== 'running').length
)

const progressPct = computed(() => {
  const total = props.run.checks.length
  if (total === 0) return 0
  if (props.run.status === 'queued') return 8
  const running = props.run.checks.some((c) => c.status === 'running') ? 0.35 : 0
  return Math.min(100, Math.round(((settledCount.value + running) / total) * 100))
})

const activeCheckLabel = computed(() => {
  if (props.run.status === 'queued') return 'Queued'
  const running = props.run.checks.find((c) => c.status === 'running')
  return running ? `Running ${running.name}` : 'Finishing'
})

const statusDotClass = computed(() => {
  switch (props.run.status) {
    case 'running':
      return 'bg-info animate-pulse'
    case 'queued':
      return 'bg-dimmed'
    case 'passed':
      return 'bg-success'
    case 'failed':
      return 'bg-error'
    default:
      return 'bg-warning'
  }
})

function checkDotClass(status: CheckResultStatus): string {
  switch (status) {
    case 'running':
      return 'bg-info animate-pulse'
    case 'passed':
      return 'bg-success'
    case 'failed':
    case 'timed-out':
    case 'error':
      return 'bg-error'
    case 'cancelled':
      return 'bg-warning'
    default:
      return 'bg-dimmed'
  }
}

const cancelMenuItems = computed<DropdownMenuItem[][]>(() => [
  [
    {
      label: 'Cancel (keep in In Review)',
      icon: 'i-tabler-player-stop',
      onSelect: () => emit('cancel', props.run, false)
    },
    {
      label: 'Cancel & kick back to In Progress',
      icon: 'i-tabler-arrow-back-up',
      color: 'warning',
      onSelect: () => emit('cancel', props.run, true)
    }
  ]
])
</script>
