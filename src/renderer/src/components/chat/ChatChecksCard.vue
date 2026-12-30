<template>
  <UCard
    variant="subtle"
    :ui="cardUi"
    :class="cardClass"
    :data-run-id="effectiveRunId ?? undefined"
  >
    <template #header>
      <div class="flex flex-wrap items-center gap-2 min-w-0">
        <UTooltip :text="effectiveRunId ? 'Open in Checks panel' : 'Starting checks…'">
          <button
            type="button"
            class="inline-flex items-center rounded focus-visible:outline-1 focus-visible:outline-primary"
            :class="
              effectiveRunId
                ? 'cursor-pointer hover:opacity-85 transition-opacity'
                : 'cursor-default'
            "
            :disabled="!effectiveRunId"
            data-checks-badge
            @click="handleOpenRun"
          >
            <UBadge
              :key="String(statusMeta.spin)"
              :label="badgeLabel"
              :color="statusMeta.color"
              :leading-icon="statusMeta.icon"
              variant="subtle"
              size="sm"
              :ui="
                statusMeta.spin
                  ? { leadingIcon: 'animate-spin motion-reduce:animate-none' }
                  : undefined
              "
            />
          </button>
        </UTooltip>

        <UTooltip
          v-if="cardId"
          :text="cardChipLabel"
        >
          <UButton
            :label="cardChipLabel"
            icon="i-tabler-layout-kanban"
            size="xs"
            color="neutral"
            variant="soft"
            class="max-w-52"
            :ui="{ label: 'truncate' }"
            data-checks-card-chip
            @click="openInBoard(cardId)"
          />
        </UTooltip>

        <UTooltip
          v-if="sharedCheckout"
          :text="SHARED_CHECKOUT_LABEL"
        >
          <UIcon
            name="i-tabler-alert-triangle"
            class="size-3.5 shrink-0 text-warning"
            aria-label="Shared checkout"
          />
        </UTooltip>

        <div class="ml-auto flex items-center gap-1.5 shrink-0">
          <span
            v-if="durationText"
            class="text-xs tabular-nums text-muted"
            data-checks-duration
          >
            {{ durationText }}
          </span>

          <template v-if="inFlight && effectiveRunId && targetPmRoot">
            <div
              v-if="canKickBack"
              class="inline-flex items-center"
            >
              <UButton
                label="Cancel"
                icon="i-tabler-player-stop"
                size="xs"
                color="neutral"
                variant="subtle"
                class="rounded-r-none"
                :loading="cancelling"
                :disabled="cancelling"
                data-checks-cancel
                @click="handleCancel(false)"
              />
              <UDropdownMenu
                :items="cancelMenuItems"
                :content="{ align: 'end' }"
              >
                <UButton
                  icon="i-tabler-chevron-down"
                  size="xs"
                  color="neutral"
                  variant="subtle"
                  class="-ml-px rounded-l-none px-1.5"
                  aria-label="Cancel options"
                  :disabled="cancelling"
                  data-checks-cancel-menu
                />
              </UDropdownMenu>
            </div>
            <UButton
              v-else
              label="Cancel"
              icon="i-tabler-player-stop"
              size="xs"
              color="neutral"
              variant="subtle"
              :loading="cancelling"
              :disabled="cancelling"
              data-checks-cancel
              @click="handleCancel(false)"
            />
          </template>

          <UButton
            v-else-if="status === 'cancelled' && canKickBack && effectiveRunId && targetPmRoot"
            label="Kick back to In Progress"
            icon="i-tabler-arrow-back-up"
            size="xs"
            color="warning"
            variant="subtle"
            :loading="kickingBack"
            :disabled="kickingBack"
            data-checks-kick-back
            @click="handleKickBack"
          />
        </div>
      </div>
    </template>

    <ul
      v-if="checks.length > 0"
      class="flex flex-col gap-1"
      data-checks-list
    >
      <li
        v-for="chk in checks"
        :key="chk.name"
        class="flex items-center gap-2 min-w-0 text-xs"
        :data-check-name="chk.name"
        :data-check-status="chk.status"
      >
        <UIcon
          :key="chk.status"
          :name="CHECK_STATUS_META[chk.status].icon"
          :class="[
            'size-3.5 shrink-0',
            checkIconColorClass(chk.status),
            CHECK_STATUS_META[chk.status].spin && 'animate-spin motion-reduce:animate-none'
          ]"
          aria-hidden="true"
        />
        <span
          class="truncate"
          :class="checkNameClass(chk.status)"
        >
          {{ chk.name }}
        </span>

        <UBadge
          v-if="(chk.failureCount ?? 0) > 0"
          :label="`${chk.failureCount} ${chk.failureCount === 1 ? 'failure' : 'failures'}`"
          color="error"
          variant="subtle"
          size="xs"
          class="shrink-0 tabular-nums"
          data-check-failure-badge
        />
        <UBadge
          v-else-if="checkStatusTag(chk.status)"
          :label="checkStatusTag(chk.status)!.label"
          :color="checkStatusTag(chk.status)!.color"
          variant="subtle"
          size="xs"
          class="shrink-0"
        />

        <span
          v-if="chk.durationMs !== undefined"
          class="ml-auto shrink-0 tabular-nums text-dimmed"
        >
          {{ formatDuration(chk.durationMs) }}
        </span>
      </li>
    </ul>

    <p
      v-else-if="status === 'queued'"
      class="text-xs text-muted"
    >
      Queued behind another check run in this folder…
    </p>
    <p
      v-else-if="status === 'running'"
      class="text-xs text-muted"
    >
      Starting checks…
    </p>
  </UCard>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  SHARED_CHECKOUT_LABEL,
  type CheckResultStatus,
  type CheckRunStatus,
  type CheckRunSummary,
  type CheckRunTrigger
} from '@shared/checks'
import { isInFlightStatus, useChecksStore } from '@renderer/stores/checks'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useKanbanCardActions } from '@renderer/composables/useKanbanCardActions'
import { useSharedNowWhile } from '@renderer/composables/useSubagentStatus'
import { notifyError } from '@renderer/utils/notifyError'
import {
  CHECK_STATUS_META,
  RUN_STATUS_META,
  formatDuration,
  type SemanticBadgeColor
} from '@renderer/components/panels/checks/checksFormat'
import {
  buildCancelCheckMenuItems,
  canKickBackCheckRun,
  formatCheckBadgeLabel,
  type ParsedCheckToolCall
} from './checkToolCard'

const props = defineProps<{
  runId: string | null
  fallback?: ParsedCheckToolCall
}>()

const checksStore = useChecksStore()
const kanbanStore = useKanbanStore()
const { openInBoard } = useKanbanCardActions()

const cancelling = ref(false)
const kickingBack = ref(false)

const effectiveRunId = computed(() => props.runId ?? props.fallback?.runId ?? null)
const liveRun = computed<CheckRunSummary | null>(() =>
  effectiveRunId.value ? (checksStore.runs[effectiveRunId.value] ?? null) : null
)

// Hydrate persisted runs on reload so slow-path runs and historical cards show
// their settled status, durations, and failure counts even before opening ChecksPanel.
watch(
  [effectiveRunId, () => checksStore.pmRoot],
  ([id, root]) => {
    if (id && root && !checksStore.runs[id]) {
      void checksStore.ensureRunLoaded(id)
    }
  },
  { immediate: true }
)

const status = computed<CheckRunStatus>(
  () => liveRun.value?.status ?? props.fallback?.status ?? 'running'
)
const inFlight = computed(() => isInFlightStatus(status.value))
const statusMeta = computed(() => RUN_STATUS_META[status.value])

const checks = computed<CheckRunSummary['checks']>(() => {
  if (liveRun.value && liveRun.value.checks.length > 0) return liveRun.value.checks
  if (props.fallback && props.fallback.checks.length > 0) return props.fallback.checks
  return liveRun.value?.checks ?? []
})

const cardId = computed(() => liveRun.value?.cardId ?? props.fallback?.cardId ?? null)
const trigger = computed<CheckRunTrigger | undefined>(
  () => liveRun.value?.trigger ?? props.fallback?.trigger
)
const sharedCheckout = computed(
  () => liveRun.value?.sharedCheckout ?? props.fallback?.sharedCheckout ?? false
)
const targetPmRoot = computed(() => liveRun.value?.pmRoot ?? checksStore.pmRoot)

const boundCard = computed(() => (cardId.value ? kanbanStore.cardByTaskId(cardId.value) : null))
const cardChipLabel = computed(
  () => boundCard.value?.title || props.fallback?.cardTitle || cardId.value || ''
)

// Ensure kanban card status is known when a verify run is active/cancelled so
// kick-back controls appear even if the Kanban panel has not been opened.
watch(
  [cardId, status],
  ([id, st]) => {
    if (id && (st === 'running' || st === 'queued' || st === 'cancelled') && !boundCard.value) {
      void kanbanStore.ensureLoaded()
    }
  },
  { immediate: true }
)

const canKickBack = computed(() =>
  canKickBackCheckRun(
    { cardId: cardId.value, trigger: trigger.value, status: status.value },
    boundCard.value?.status
  )
)

const startedAt = computed(() => liveRun.value?.startedAt ?? props.fallback?.startedAt)
const finishedAt = computed(() => liveRun.value?.finishedAt ?? props.fallback?.finishedAt)

const now = useSharedNowWhile(
  () =>
    status.value === 'running' && startedAt.value !== undefined && finishedAt.value === undefined
)

const durationText = computed<string>(() => {
  if (startedAt.value !== undefined && finishedAt.value !== undefined) {
    return formatDuration(Math.max(0, finishedAt.value - startedAt.value))
  }
  if (status.value === 'running' && startedAt.value !== undefined) {
    return formatDuration(Math.max(0, now.value - startedAt.value))
  }
  if (!inFlight.value && checks.value.length > 0) {
    const durations = checks.value
      .map((c) => c.durationMs)
      .filter((d): d is number => typeof d === 'number' && Number.isFinite(d) && d >= 0)
    if (durations.length > 0) {
      return formatDuration(durations.reduce((acc, d) => acc + d, 0))
    }
  }
  return ''
})

const badgeLabel = computed(() => formatCheckBadgeLabel(status.value, checks.value))

const hasBody = computed(
  () => checks.value.length > 0 || status.value === 'queued' || status.value === 'running'
)

const cardUi = computed(() => ({
  header: 'px-3! py-2!',
  body: hasBody.value ? 'px-3! py-2!' : 'hidden',
  footer: 'p-0!'
}))

const cardClass = computed(() => [
  'transition-colors',
  status.value === 'failed' && 'ring-error/40'
])

const cancelMenuItems = computed(() =>
  buildCancelCheckMenuItems((kickBack) => void handleCancel(kickBack))
)

function checkIconColorClass(st: CheckResultStatus): string {
  switch (st) {
    case 'running':
      return 'text-info'
    case 'passed':
      return 'text-success'
    case 'failed':
    case 'timed-out':
    case 'error':
      return 'text-error'
    case 'cancelled':
      return 'text-warning'
    default:
      return 'text-dimmed'
  }
}

function checkNameClass(st: CheckResultStatus): string {
  switch (st) {
    case 'running':
      return 'text-highlighted font-medium'
    case 'failed':
    case 'timed-out':
    case 'error':
      return 'text-error font-medium'
    case 'cancelled':
      return 'text-warning'
    case 'skipped':
    case 'pending':
      return 'text-muted'
    default:
      return 'text-default'
  }
}

function checkStatusTag(
  st: CheckResultStatus
): { label: string; color: SemanticBadgeColor } | null {
  switch (st) {
    case 'timed-out':
      return { label: 'Timed out', color: 'error' }
    case 'error':
      return { label: 'Error', color: 'error' }
    case 'cancelled':
      return { label: 'Cancelled', color: 'warning' }
    case 'skipped':
      return { label: 'Skipped', color: 'neutral' }
    default:
      return null
  }
}

function handleOpenRun(): void {
  if (liveRun.value) {
    checksStore.openRun(liveRun.value)
  } else if (effectiveRunId.value) {
    checksStore.openRun(effectiveRunId.value)
  }
}

async function handleCancel(kickBack: boolean): Promise<void> {
  const id = effectiveRunId.value
  const root = targetPmRoot.value
  if (!id || !root || cancelling.value) return
  cancelling.value = true
  try {
    await checksStore.cancelRun(root, id, { kickBack })
  } catch (error) {
    notifyError({
      title: kickBack ? "Couldn't cancel and kick card back" : "Couldn't cancel the check run",
      error
    })
  } finally {
    cancelling.value = false
  }
}

async function handleKickBack(): Promise<void> {
  const id = effectiveRunId.value
  const root = targetPmRoot.value
  if (!id || !root || kickingBack.value) return
  kickingBack.value = true
  try {
    const ok = await checksStore.kickBackRun(root, id)
    if (!ok) {
      notifyError({
        title: "Couldn't kick card back to In Progress",
        description: 'The card is no longer in In Review or cannot be kicked back.'
      })
    }
  } catch (error) {
    notifyError({ title: "Couldn't kick card back to In Progress", error })
  } finally {
    kickingBack.value = false
  }
}
</script>
