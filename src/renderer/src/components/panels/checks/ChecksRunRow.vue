<template>
  <div
    class="group relative flex flex-col gap-1 rounded-md px-2 py-1.5 transition-colors"
    :class="selected ? 'bg-elevated text-highlighted' : 'hover:bg-elevated/60'"
    :data-run-id="run.id"
  >
    <!-- Primary line: status icon, folder name, duration, cancel (in flight) -->
    <div class="flex items-center gap-1.5 min-w-0">
      <button
        type="button"
        class="flex flex-1 min-w-0 items-center gap-1.5 text-left cursor-pointer focus:outline-none"
        :aria-current="selected ? 'true' : undefined"
        @click="emit('select', run.id)"
      >
        <UIcon
          :name="statusMeta.icon"
          class="size-3.5 shrink-0"
          :class="[iconColorClass, statusMeta.spin ? 'animate-spin' : '']"
        />
        <span class="truncate text-xs font-medium text-highlighted">
          {{ folderLabel }}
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
          :loading="cancelling"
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
        :loading="cancelling"
        @click.stop="emit('cancel', run)"
      />
    </div>

    <!-- In-flight live per-check progress (quiet inline text, no badges) -->
    <div
      v-if="inFlight && run.checks.length > 0"
      class="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 pl-5 text-xs text-muted"
    >
      <span
        v-for="chk in run.checks"
        :key="chk.name"
        class="inline-flex items-center gap-1"
      >
        <UIcon
          :name="CHECK_STATUS_META[chk.status].icon"
          class="size-3 shrink-0"
          :class="[
            colorClassFor(CHECK_STATUS_META[chk.status].color),
            CHECK_STATUS_META[chk.status].spin ? 'animate-spin' : ''
          ]"
        />
        <span :class="chk.status === 'running' ? 'text-highlighted' : ''">
          {{ chk.name }}
        </span>
      </span>
    </div>

    <!-- Settled metadata line: quiet middot-separated summary, trigger, timestamp -->
    <div
      v-else
      class="flex items-center gap-1.5 pl-5 text-xs text-muted min-w-0"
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
      <span class="truncate text-dimmed">{{ triggerText }}</span>
      <span class="ml-auto shrink-0 tabular-nums text-dimmed">
        {{ timestampText }}
      </span>
    </div>

    <!-- Optional clickable card link (quiet inline button, no pill) -->
    <div
      v-if="run.cardId"
      class="pl-5 min-w-0"
    >
      <button
        type="button"
        class="inline-flex max-w-full items-center gap-1 text-xs text-dimmed hover:text-highlighted transition-colors cursor-pointer"
        :aria-label="`Open card ${cardLabel}`"
        @click.stop="emit('open-card', run.cardId)"
      >
        <UIcon
          name="i-tabler-layout-kanban"
          class="size-3 shrink-0"
        />
        <span class="truncate">{{ cardLabel }}</span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import { isFailedResult, type CheckRunSummary } from '@shared/checks'
import { isInFlightStatus } from '@renderer/stores/checks'
import {
  CHECK_STATUS_META,
  RUN_STATUS_META,
  folderName,
  formatRunElapsed,
  formatTimestamp,
  passFailSummary,
  triggerLabel,
  type SemanticBadgeColor
} from './checksFormat'

const props = defineProps<{
  run: CheckRunSummary
  selected: boolean
  nowMs: number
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
const statusMeta = computed(() => RUN_STATUS_META[props.run.status])
const folderLabel = computed(() => folderName(props.run.dir))
const elapsedText = computed(() => formatRunElapsed(props.run, props.nowMs))
const failedCount = computed(() => props.run.checks.filter(isFailedResult).length)
const summaryText = computed(() => passFailSummary(props.run.checks))
const triggerText = computed(() => triggerLabel(props.run.trigger))
const timestampText = computed(() => formatTimestamp(props.run.startedAt, props.nowMs))
const cardLabel = computed(() => props.cardTitle || props.run.cardId || '')

function colorClassFor(color: SemanticBadgeColor): string {
  switch (color) {
    case 'success':
      return 'text-success'
    case 'error':
      return 'text-error'
    case 'warning':
      return 'text-warning'
    case 'info':
      return 'text-info'
    default:
      return 'text-dimmed'
  }
}

const iconColorClass = computed(() => colorClassFor(statusMeta.value.color))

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
