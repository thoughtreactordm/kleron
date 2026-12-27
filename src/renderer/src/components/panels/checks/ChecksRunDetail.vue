<template>
  <div class="flex h-full min-h-0 flex-col overflow-hidden">
    <!-- Selected run header -->
    <div class="flex flex-wrap items-center gap-2 border-b border-default px-3 py-2 shrink-0">
      <UBadge
        :label="statusMeta.label"
        :icon="statusMeta.icon"
        :color="statusMeta.color"
        variant="subtle"
        size="sm"
        :ui="{ leadingIcon: statusMeta.spin ? 'animate-spin' : undefined }"
      />

      <UTooltip :text="runSummary.dir">
        <span
          class="flex items-center gap-1 text-xs font-medium text-highlighted truncate max-w-52"
        >
          <UIcon
            name="i-tabler-folder"
            class="size-3.5 shrink-0 text-muted"
          />
          <span class="truncate">{{ folderLabel }}</span>
        </span>
      </UTooltip>

      <UTooltip
        v-if="runSummary.sharedCheckout"
        :text="SHARED_CHECKOUT_LABEL"
      >
        <UBadge
          label="Shared checkout"
          icon="i-tabler-alert-triangle"
          color="warning"
          variant="soft"
          size="xs"
        />
      </UTooltip>

      <UButton
        v-if="runSummary.cardId"
        :label="cardLabel"
        icon="i-tabler-layout-kanban"
        size="xs"
        color="neutral"
        variant="outline"
        class="max-w-48"
        :ui="{ label: 'truncate' }"
        @click="openCard(runSummary.cardId)"
      />

      <UBadge
        :label="triggerText"
        :icon="triggerIconName"
        color="neutral"
        variant="soft"
        size="xs"
      />

      <span class="text-xs tabular-nums text-muted">
        {{ elapsedText }}
      </span>

      <div class="ml-auto flex items-center gap-1.5">
        <UButton
          v-if="inFlight"
          label="Cancel"
          icon="i-tabler-player-stop"
          size="xs"
          color="error"
          variant="subtle"
          :loading="cancelling"
          @click="handleCancel(false)"
        />
        <UButton
          v-if="canKickBack"
          label="Kick back to In Progress"
          icon="i-tabler-arrow-back-up"
          size="xs"
          color="warning"
          variant="subtle"
          :loading="kickingBack"
          @click="handleKickBack"
        />
        <UButton
          v-if="!inFlight"
          label="Re-run"
          icon="i-tabler-player-play"
          size="xs"
          color="neutral"
          variant="subtle"
          :loading="rerunning"
          @click="handleRerun"
        />
      </div>
    </div>

    <!-- Per-check selector strip -->
    <div
      v-if="checksList.length > 0"
      class="flex flex-wrap items-center gap-1.5 border-b border-default bg-elevated/40 px-3 py-1.5 shrink-0"
      role="tablist"
      aria-label="Checks in run"
    >
      <UButton
        v-for="chk in checksList"
        :key="chk.name"
        role="tab"
        :aria-selected="selectedCheckName === chk.name"
        size="xs"
        :color="selectedCheckName === chk.name ? 'primary' : 'neutral'"
        :variant="selectedCheckName === chk.name ? 'soft' : 'ghost'"
        @click="selectCheck(chk.name)"
      >
        <template #leading>
          <UIcon
            :name="CHECK_STATUS_META[chk.status].icon"
            class="size-3.5"
            :class="[
              checkIconColor(chk.status),
              CHECK_STATUS_META[chk.status].spin ? 'animate-spin' : ''
            ]"
          />
        </template>
        <span>{{ chk.name }}</span>
        <template #trailing>
          <UBadge
            v-if="chk.failureCount > 0"
            :label="String(chk.failureCount)"
            color="error"
            variant="subtle"
            size="xs"
          />
          <span
            v-if="chk.durationMs !== undefined"
            class="text-xs tabular-nums text-muted"
          >
            {{ formatDuration(chk.durationMs) }}
          </span>
        </template>
      </UButton>
    </div>

    <!-- Selected check details: metadata, structured failures, live/persisted output -->
    <div class="flex flex-1 min-h-0 flex-col overflow-hidden">
      <div
        v-if="selectedCheck"
        class="flex flex-wrap items-center gap-2 border-b border-default px-3 py-1.5 text-xs text-muted shrink-0"
      >
        <UBadge
          :label="CHECK_STATUS_META[selectedCheck.status].label"
          :color="CHECK_STATUS_META[selectedCheck.status].color"
          variant="subtle"
          size="xs"
        />
        <UBadge
          v-if="selectedCheck.exitCode !== null"
          :label="`exit ${selectedCheck.exitCode}`"
          :color="selectedCheck.exitCode === 0 ? 'neutral' : 'error'"
          variant="outline"
          size="xs"
        />
        <span
          v-if="selectedCheck.durationMs !== undefined"
          class="tabular-nums"
        >
          {{ formatDuration(selectedCheck.durationMs) }}
        </span>
        <code
          v-if="selectedCheck.command"
          class="truncate font-mono text-xs text-dimmed"
        >
          $ {{ selectedCheck.command }}
        </code>
        <span
          v-if="selectedCheck.note"
          class="text-warning"
        >
          {{ selectedCheck.note }}
        </span>
        <div class="ml-auto flex items-center gap-1.5">
          <UBadge
            v-if="streaming"
            label="Live"
            color="info"
            variant="subtle"
            size="xs"
          />
          <UButton
            :label="copied ? 'Copied' : 'Copy'"
            :icon="copied ? 'i-tabler-check' : 'i-tabler-copy'"
            size="xs"
            color="neutral"
            variant="ghost"
            :disabled="!displayedOutput"
            @click="handleCopyLog"
          />
        </div>
      </div>

      <!-- Structured failures (clickable file:line links) -->
      <div
        v-if="selectedCheck && (selectedCheck.failures.length > 0 || selectedCheck.summary?.length)"
        class="max-h-48 overflow-y-auto border-b border-default bg-error/5 px-3 py-2 shrink-0"
      >
        <div
          v-if="selectedCheck.failures.length > 0"
          class="space-y-1"
        >
          <div class="text-xs font-medium text-error">
            {{ selectedCheck.failureCount }}
            {{ selectedCheck.failureCount === 1 ? 'failure' : 'failures' }}
            <span
              v-if="selectedCheck.failureCount > selectedCheck.failures.length"
              class="text-muted font-normal"
            >
              (showing first {{ selectedCheck.failures.length }})
            </span>
          </div>
          <div
            v-for="(failure, idx) in selectedCheck.failures"
            :key="idx"
            class="flex flex-wrap items-baseline gap-1.5 text-xs"
          >
            <UButton
              v-if="failure.file"
              :label="formatFailureLocation(failure)"
              size="xs"
              color="primary"
              variant="link"
              class="p-0 font-mono text-xs shrink-0"
              @click="openFailureFile(failure)"
            />
            <UBadge
              v-if="failure.code"
              :label="failure.code"
              color="error"
              variant="soft"
              size="xs"
            />
            <span
              v-if="failure.test"
              class="font-medium text-highlighted"
            >
              {{ failure.test }}
            </span>
            <span class="text-default break-words">
              {{ failure.message }}
            </span>
          </div>
        </div>
        <div
          v-else-if="selectedCheck.summary?.length"
          class="space-y-0.5 font-mono text-xs text-default"
        >
          <div
            v-for="(line, idx) in selectedCheck.summary"
            :key="idx"
            class="whitespace-pre-wrap break-words"
          >
            {{ line }}
          </div>
        </div>
      </div>

      <!-- Output log viewer -->
      <div
        ref="logEl"
        class="flex-1 min-h-0 overflow-auto p-3 font-mono text-xs leading-relaxed text-default"
      >
        <pre
          v-if="displayedOutput"
          class="m-0 whitespace-pre-wrap break-words select-text"
          >{{ displayedOutput }}</pre>
        <div
          v-else
          class="text-xs text-muted"
        >
          {{ emptyOutputMessage }}
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import {
  isFailedResult,
  SHARED_CHECKOUT_LABEL,
  type CheckFailure,
  type CheckResult,
  type CheckResultStatus,
  type CheckRunDetail,
  type CheckRunSummary
} from '@shared/checks'
import { isInFlightStatus, useChecksStore } from '@renderer/stores/checks'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useKanbanCardActions } from '@renderer/composables/useKanbanCardActions'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import { copyToClipboard } from '@renderer/utils/clipboard'
import { notifyError } from '@renderer/utils/notifyError'
import {
  CHECK_STATUS_META,
  RUN_STATUS_META,
  folderName,
  formatDuration,
  formatFailureLocation,
  formatRunElapsed,
  stripAnsi,
  triggerIcon,
  triggerLabel
} from './checksFormat'

const props = defineProps<{
  runSummary: CheckRunSummary
  nowMs: number
}>()

const checksStore = useChecksStore()
const kanbanStore = useKanbanStore()
const { openInBoard } = useKanbanCardActions()
const editorPanel = useEditorPanel()

const detail = ref<CheckRunDetail | null>(null)
const selectedCheckName = ref<string | null>(null)
const userPinnedCheck = ref(false)
const liveOutput = ref('')
const streaming = ref(false)
const cancelling = ref(false)
const kickingBack = ref(false)
const rerunning = ref(false)
const copied = ref(false)
const logEl = useTemplateRef<HTMLElement>('logEl')

let unsubscribeLog: (() => void) | null = null
let copiedTimer: ReturnType<typeof setTimeout> | null = null
let detailSeq = 0
let subSeq = 0

const inFlight = computed(() => isInFlightStatus(props.runSummary.status))
const statusMeta = computed(() => RUN_STATUS_META[props.runSummary.status])
const folderLabel = computed(() => folderName(props.runSummary.dir))
const elapsedText = computed(() => formatRunElapsed(props.runSummary, props.nowMs))
const triggerText = computed(() => triggerLabel(props.runSummary.trigger))
const triggerIconName = computed(() => triggerIcon(props.runSummary.trigger))

const boundCard = computed(() =>
  props.runSummary.cardId ? kanbanStore.cardByTaskId(props.runSummary.cardId) : null
)
const cardLabel = computed(() => boundCard.value?.title || props.runSummary.cardId || '')

const isVerifyRun = computed(
  () =>
    props.runSummary.trigger === 'verify' ||
    detail.value?.run.stage === 'verify' ||
    (props.runSummary.trigger === undefined && !!props.runSummary.cardId)
)

const canKickBack = computed(() => {
  if (!props.runSummary.cardId || !isVerifyRun.value) return false
  if (
    props.runSummary.status !== 'cancelled' &&
    props.runSummary.status !== 'running' &&
    props.runSummary.status !== 'queued'
  ) {
    return false
  }
  return boundCard.value?.status === 'in-review'
})

// Merge structured results from checks:get with live summary fallback while detail loads.
const checksList = computed<CheckResult[]>(() => {
  if (detail.value && detail.value.run.id === props.runSummary.id) {
    return detail.value.run.results
  }
  return props.runSummary.checks.map((c) => ({
    name: c.name,
    command: '',
    parser: 'exit',
    blocking: 'override',
    status: c.status,
    exitCode: null,
    durationMs: c.durationMs,
    failures: [],
    failureCount: c.failureCount ?? 0
  }))
})

const selectedCheck = computed<CheckResult | null>(
  () =>
    checksList.value.find((c) => c.name === selectedCheckName.value) ?? checksList.value[0] ?? null
)

function defaultCheckName(checks: CheckRunSummary['checks']): string | null {
  const running = checks.find((c) => c.status === 'running')
  if (running) return running.name
  const failed = checks.find(isFailedResult)
  if (failed) return failed.name
  return checks[0]?.name ?? null
}

function selectCheck(name: string): void {
  userPinnedCheck.value = true
  selectedCheckName.value = name
}

function checkIconColor(status: CheckResultStatus): string {
  switch (CHECK_STATUS_META[status].color) {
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
}

function stopLogSubscription(): void {
  subSeq++
  if (unsubscribeLog) {
    unsubscribeLog()
    unsubscribeLog = null
  }
  streaming.value = false
}

function isScrolledNearBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight < 48
}

async function fetchDetail(): Promise<void> {
  const seq = ++detailSeq
  const { pmRoot, id } = props.runSummary
  try {
    const loaded = await checksStore.getRunDetail(pmRoot, id)
    if (seq !== detailSeq) return
    detail.value = loaded
  } catch (error) {
    if (seq !== detailSeq) return
    notifyError({ title: "Couldn't load check run details", error })
  }
}

async function syncLogSubscription(): Promise<void> {
  stopLogSubscription()
  const checkName = selectedCheckName.value
  if (!inFlight.value || !checkName) return

  const seq = ++subSeq
  const { pmRoot, id } = props.runSummary
  liveOutput.value = ''
  try {
    const sub = await checksStore.subscribeLog(pmRoot, id, checkName, (payload) => {
      if (seq !== subSeq) return
      const el = logEl.value
      const shouldStick = el ? isScrolledNearBottom(el) : true
      liveOutput.value += payload.chunk
      if (shouldStick && el) {
        void nextTick(() => {
          if (logEl.value) logEl.value.scrollTop = logEl.value.scrollHeight
        })
      }
    })
    if (seq !== subSeq) {
      sub.unsubscribe()
      return
    }
    unsubscribeLog = sub.unsubscribe
    streaming.value = true
    liveOutput.value = sub.snapshot
    void nextTick(() => {
      if (logEl.value) logEl.value.scrollTop = logEl.value.scrollHeight
    })
  } catch (error) {
    if (seq !== subSeq) return
    notifyError({ title: "Couldn't stream live check output", error })
  }
}

const displayedOutput = computed(() => {
  const name = selectedCheck.value?.name
  if (!name) return ''
  const raw =
    streaming.value || (inFlight.value && liveOutput.value)
      ? liveOutput.value
      : (detail.value?.run.id === props.runSummary.id ? detail.value.tails[name] : '') || ''
  return stripAnsi(raw)
})

const emptyOutputMessage = computed(() => {
  if (props.runSummary.status === 'queued') return 'Queued behind another run in this folder…'
  if (selectedCheck.value?.status === 'pending') return 'Waiting to run…'
  if (selectedCheck.value?.status === 'running') return 'Running — waiting for output…'
  if (selectedCheck.value?.status === 'skipped') return selectedCheck.value.note || 'Skipped.'
  return 'No output recorded for this check.'
})

// Reset selection when switching runs.
watch(
  () => props.runSummary.id,
  () => {
    userPinnedCheck.value = false
    selectedCheckName.value = defaultCheckName(props.runSummary.checks)
    liveOutput.value = ''
    void fetchDetail()
  },
  { immediate: true }
)

// Follow the currently running check while in flight unless the user picked another tab,
// and refresh structured detail whenever check statuses change (captures failures/exitCode/tails).
watch(
  () =>
    `${props.runSummary.status}|${props.runSummary.checks.map((c) => `${c.name}:${c.status}`).join(',')}`,
  () => {
    if (!userPinnedCheck.value || !selectedCheckName.value) {
      selectedCheckName.value = defaultCheckName(props.runSummary.checks)
    }
    void fetchDetail()
  }
)

// Subscribe to pushed live logs only while this run is in flight.
watch(
  [() => props.runSummary.id, () => inFlight.value, selectedCheckName],
  () => {
    void syncLogSubscription()
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  stopLogSubscription()
  if (copiedTimer) clearTimeout(copiedTimer)
})

function openCard(cardId: string): void {
  openInBoard(cardId)
}

function openFailureFile(failure: CheckFailure): void {
  if (!failure.file) return
  void editorPanel.openFile(failure.file, {
    line: failure.line,
    column: failure.column,
    roots: [props.runSummary.dir, props.runSummary.pmRoot]
  })
}

async function handleCancel(kickBack: boolean): Promise<void> {
  cancelling.value = true
  try {
    await checksStore.cancelRun(props.runSummary.pmRoot, props.runSummary.id, { kickBack })
  } catch (error) {
    notifyError({ title: "Couldn't cancel the check run", error })
  } finally {
    cancelling.value = false
  }
}

async function handleKickBack(): Promise<void> {
  kickingBack.value = true
  try {
    const ok = await checksStore.kickBackRun(props.runSummary.pmRoot, props.runSummary.id)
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

async function handleRerun(): Promise<void> {
  rerunning.value = true
  try {
    await checksStore.runAndReport({
      pmRoot: props.runSummary.pmRoot,
      dir: props.runSummary.dir,
      ...(props.runSummary.cardId ? { cardId: props.runSummary.cardId } : {})
    })
  } finally {
    rerunning.value = false
  }
}

async function handleCopyLog(): Promise<void> {
  if (!displayedOutput.value) return
  try {
    const ok = await copyToClipboard(displayedOutput.value)
    if (!ok) {
      notifyError({
        title: "Couldn't copy check output",
        description: 'Clipboard write did not take effect. Try again.'
      })
      return
    }
    copied.value = true
    if (copiedTimer) clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => {
      copied.value = false
    }, 1500)
  } catch (error) {
    notifyError({ title: "Couldn't copy check output", error })
  }
}
</script>
