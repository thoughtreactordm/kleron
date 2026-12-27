<template>
  <div
    class="group relative flex flex-col gap-1 rounded-md px-2.5 py-2 transition-colors border"
    :class="selected ? 'bg-elevated border-accented' : 'border-transparent hover:bg-elevated/60'"
    :data-run-id="run.id"
  >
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

      <span class="shrink-0 text-xs tabular-nums text-muted">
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
          color="error"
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
        color="error"
        variant="ghost"
        aria-label="Cancel check run"
        :loading="cancelling"
        @click.stop="emit('cancel', run)"
      />
    </div>

    <!-- In-flight live per-check indicators -->
    <div
      v-if="inFlight && run.checks.length > 0"
      class="flex flex-wrap items-center gap-1 pl-5"
    >
      <UTooltip
        v-for="chk in run.checks"
        :key="chk.name"
        :text="`${chk.name}: ${CHECK_STATUS_META[chk.status].label}`"
      >
        <UBadge
          :label="chk.name"
          :icon="CHECK_STATUS_META[chk.status].icon"
          :color="CHECK_STATUS_META[chk.status].color"
          variant="subtle"
          size="xs"
          :ui="{ leadingIcon: CHECK_STATUS_META[chk.status].spin ? 'animate-spin' : undefined }"
        />
      </UTooltip>
    </div>

    <!-- Summary, card link, trigger & timestamp -->
    <div class="flex flex-wrap items-center gap-1.5 pl-5 text-xs text-muted">
      <UBadge
        v-if="!inFlight"
        :label="statusMeta.label"
        :color="statusMeta.color"
        variant="subtle"
        size="xs"
      />
      <span>{{ summaryText }}</span>
      <UBadge
        :label="triggerText"
        :icon="triggerIconName"
        color="neutral"
        variant="soft"
        size="xs"
      />
      <UBadge
        v-if="run.cardId"
        as="button"
        type="button"
        :label="cardLabel"
        icon="i-tabler-layout-kanban"
        color="neutral"
        variant="outline"
        size="xs"
        class="cursor-pointer max-w-36"
        :ui="{ label: 'truncate' }"
        :aria-label="`Open card ${cardLabel}`"
        @click.stop="emit('open-card', run.cardId)"
      />
      <span
        v-if="!inFlight"
        class="ml-auto shrink-0 tabular-nums text-dimmed"
      >
        {{ timestampText }}
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import type { CheckRunSummary } from '@shared/checks'
import { isInFlightStatus } from '@renderer/stores/checks'
import {
  CHECK_STATUS_META,
  RUN_STATUS_META,
  folderName,
  formatRunElapsed,
  formatTimestamp,
  passFailSummary,
  triggerIcon,
  triggerLabel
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
const summaryText = computed(() => passFailSummary(props.run.checks))
const triggerText = computed(() => triggerLabel(props.run.trigger))
const triggerIconName = computed(() => triggerIcon(props.run.trigger))
const timestampText = computed(() => formatTimestamp(props.run.startedAt, props.nowMs))
const cardLabel = computed(() => props.cardTitle || props.run.cardId || '')

const iconColorClass = computed(() => {
  switch (statusMeta.value.color) {
    case 'success':
      return 'text-success'
    case 'error':
      return 'text-error'
    case 'warning':
      return 'text-warning'
    case 'info':
      return 'text-info'
    default:
      return 'text-muted'
  }
})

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
