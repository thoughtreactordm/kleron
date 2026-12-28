<template>
  <UContextMenu :items="contextMenuItems">
    <UCard
      variant="soft"
      :ui="cardUi"
      :class="cardClass"
      :data-run-id="run.id"
      draggable="true"
      @dragstart="handleDragStart"
      @click="emit('select', run.id)"
    >
      <!-- Line 1: status icon, primary title (card title or folder), duration, stop / hover open cue -->
      <div class="flex items-center gap-2 min-w-0">
        <button
          type="button"
          class="flex flex-1 min-w-0 items-center gap-1.5 rounded-sm text-left cursor-pointer focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primary"
          :aria-current="selected && !slim ? 'true' : undefined"
          :title="slim ? 'Open check run details' : undefined"
          @click.stop="emit('select', run.id)"
        >
          <UIcon
            :name="statusMeta.icon"
            :class="['size-3.5 shrink-0', statusIconColorClass, statusMeta.spin && 'animate-spin']"
            aria-hidden="true"
          />
          <span class="flex-1 min-w-0 type-item-title text-highlighted leading-snug truncate">
            {{ primaryTitle }}
          </span>
        </button>

        <div class="inline-flex items-center shrink-0">
          <span class="text-xs tabular-nums text-muted">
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
              class="ml-1"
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
            class="ml-1"
            aria-label="Cancel check run"
            :disabled="cancelling"
            @click.stop="emit('cancel', run)"
          />
          <span
            v-else-if="slim"
            class="inline-flex items-center overflow-hidden max-w-0 opacity-0 transition-all duration-150 group-hover:max-w-4 group-hover:ml-1 group-hover:opacity-100 group-focus-within:max-w-4 group-focus-within:ml-1 group-focus-within:opacity-100"
            aria-hidden="true"
          >
            <UIcon
              name="i-tabler-arrow-up-right"
              class="size-3.5 shrink-0 text-muted"
            />
          </span>
        </div>
      </div>

      <!-- In-flight progress bar & active check label -->
      <template v-if="inFlight">
        <div class="space-y-1 pt-0.5">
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
        class="flex items-center gap-1.5 text-xs min-w-0"
      >
        <span
          class="shrink-0 tabular-nums"
          :class="summaryColorClass"
        >
          {{ summaryText }}
        </span>
        <span
          class="text-dimmed"
          aria-hidden="true"
        >
          ·
        </span>
        <span class="truncate text-muted">{{ secondaryMeta }}</span>
        <span class="ml-auto shrink-0 tabular-nums text-dimmed">
          {{ timestampText }}
        </span>
      </div>

      <!-- Slim mode: inset etched divider + aligned per-check breakdown -->
      <template v-if="slim && run.checks.length > 0">
        <USeparator class="my-0.5" />
        <div
          class="flex flex-col gap-1 text-xs"
          data-slim-checks
        >
          <div
            v-for="chk in run.checks"
            :key="chk.name"
            class="flex items-center gap-1.5 min-w-0"
          >
            <span
              class="size-1.5 rounded-full shrink-0"
              :class="checkDotClass(chk.status)"
            />
            <span
              class="truncate"
              :class="checkNameClass(chk.status)"
            >
              {{ chk.name }}
            </span>
            <span
              v-if="(chk.failureCount ?? 0) > 0"
              class="shrink-0 tabular-nums font-medium text-error"
            >
              ({{ chk.failureCount }})
            </span>
            <span
              v-else-if="checkStateHint(chk.status)"
              class="shrink-0 text-dimmed"
            >
              {{ checkStateHint(chk.status) }}
            </span>
            <span
              v-if="chk.durationMs !== undefined && !inFlight"
              class="ml-auto shrink-0 tabular-nums text-dimmed"
            >
              {{ formatDuration(chk.durationMs) }}
            </span>
          </div>
        </div>
      </template>
    </UCard>
  </UContextMenu>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ContextMenuItem, DropdownMenuItem } from '@nuxt/ui'
import {
  isFailedResult,
  type CheckResultStatus,
  type CheckRunDetail,
  type CheckRunSummary
} from '@shared/checks'
import { isInFlightStatus, useChecksStore } from '@renderer/stores/checks'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import {
  buildCheckRunContextCard,
  formatCheckRunContext,
  setCheckRunDragData
} from '@renderer/utils/checkContextCard'
import { copyToClipboard } from '@renderer/utils/clipboard'
import { notifyError } from '@renderer/utils/notifyError'
import {
  RUN_STATUS_META,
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

const checksStore = useChecksStore()
const contextCardsStore = useContextCardsStore()
const toast = useToast()
const deleting = ref(false)

const cardUi = {
  body: 'px-2.5! py-2! flex flex-col gap-1',
  header: 'p-0!',
  footer: 'p-0!'
}

const cardClass = computed(() => [
  'group shrink-0 cursor-pointer select-none transition',
  'hover:bg-elevated focus-within:bg-elevated',
  props.selected && !props.slim && 'ring-2 ring-inset ring-primary bg-elevated'
])

const inFlight = computed(() => isInFlightStatus(props.run.status))
const statusMeta = computed(() => RUN_STATUS_META[props.run.status])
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

const statusIconColorClass = computed(() => {
  switch (props.run.status) {
    case 'running':
      return 'text-info'
    case 'passed':
      return 'text-success'
    case 'failed':
      return 'text-error'
    case 'cancelled':
      return 'text-warning'
    default:
      return 'text-dimmed'
  }
})

const summaryColorClass = computed(() => {
  if (failedCount.value > 0) return 'text-error font-medium'
  if (props.run.status === 'cancelled') return 'text-warning font-medium'
  return 'text-toned'
})

function checkNameClass(status: CheckResultStatus): string {
  switch (status) {
    case 'running':
      return 'text-highlighted font-medium'
    case 'failed':
    case 'timed-out':
    case 'error':
      return 'text-error font-medium'
    case 'cancelled':
      return 'text-warning'
    default:
      return 'text-toned'
  }
}

function checkStateHint(status: CheckResultStatus): string | null {
  switch (status) {
    case 'cancelled':
      return 'cancelled'
    case 'timed-out':
      return 'timed out'
    case 'skipped':
      return 'skipped'
    default:
      return null
  }
}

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

const contextMenuItems = computed<ContextMenuItem[][]>(() => {
  const contextGroup: ContextMenuItem[] = [
    {
      label: 'Pin to Chat',
      icon: 'i-tabler-pin',
      onSelect: () => void handlePinToChat()
    },
    {
      label: 'Copy',
      icon: 'i-tabler-copy',
      onSelect: () => void handleCopy()
    }
  ]

  const lifecycleGroup: ContextMenuItem[] = []
  if (inFlight.value && props.canKickBack) {
    lifecycleGroup.push(
      {
        label: 'Cancel (keep in In Review)',
        icon: 'i-tabler-player-stop',
        disabled: props.cancelling,
        onSelect: () => emit('cancel', props.run, false)
      },
      {
        label: 'Cancel & kick back to In Progress',
        icon: 'i-tabler-arrow-back-up',
        color: 'warning',
        disabled: props.cancelling,
        onSelect: () => emit('cancel', props.run, true)
      }
    )
  } else if (inFlight.value) {
    lifecycleGroup.push({
      label: 'Cancel',
      icon: 'i-tabler-player-stop',
      disabled: props.cancelling,
      onSelect: () => emit('cancel', props.run)
    })
  }
  lifecycleGroup.push({
    label: 'Delete',
    icon: 'i-tabler-trash',
    color: 'error',
    disabled: deleting.value,
    onSelect: () => void handleDelete()
  })

  return [contextGroup, lifecycleGroup]
})

function handleDragStart(event: DragEvent): void {
  setCheckRunDragData(event, props.run, {
    cardTitle: props.cardTitle,
    detail: checksStore.cachedDetail(props.run)
  })
}

async function loadDetailForContext(): Promise<CheckRunDetail | null> {
  const cached = checksStore.cachedDetail(props.run)
  if (cached) return cached
  try {
    return await checksStore.getRunDetail(props.run.pmRoot, props.run.id)
  } catch {
    // Fall back to summary-only context when full detail cannot be read.
    return null
  }
}

async function handlePinToChat(): Promise<void> {
  try {
    const detail = await loadDetailForContext()
    contextCardsStore.add(
      buildCheckRunContextCard(props.run, { cardTitle: props.cardTitle, detail })
    )
  } catch (error) {
    notifyError({ title: "Couldn't pin check run to chat", error })
  }
}

async function handleCopy(): Promise<void> {
  try {
    const detail = await loadDetailForContext()
    const text = formatCheckRunContext(props.run, { cardTitle: props.cardTitle, detail })
    const ok = await copyToClipboard(text)
    if (!ok) {
      notifyError({
        title: "Couldn't copy check run",
        description: 'Clipboard write did not take effect. Try again.'
      })
      return
    }
    toast.add({ title: 'Check run copied', icon: 'i-tabler-copy', color: 'success' })
  } catch (error) {
    notifyError({ title: "Couldn't copy check run", error })
  }
}

async function handleDelete(): Promise<void> {
  if (deleting.value) return
  deleting.value = true
  try {
    const ok = await checksStore.deleteRun(props.run.pmRoot, props.run.id)
    if (!ok) {
      notifyError({
        title: "Couldn't delete check run",
        description: 'This check run may have already been removed.'
      })
    }
  } catch (error) {
    notifyError({ title: "Couldn't delete check run", error })
  } finally {
    deleting.value = false
  }
}
</script>
