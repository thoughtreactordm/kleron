<template>
  <div class="flex h-full min-h-0 flex-col overflow-hidden">
    <!-- Selected run header: quiet monochrome metadata + single semantic status cue -->
    <div
      class="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-default px-3 py-2 shrink-0 text-xs"
    >
      <span class="inline-flex items-center gap-1.5 font-medium text-highlighted">
        <UIcon
          :name="statusMeta.icon"
          class="size-3.5 shrink-0"
          :class="[colorClassFor(statusMeta.color), statusMeta.spin ? 'animate-spin' : '']"
        />
        <span>{{ statusMeta.label }}</span>
      </span>

      <span
        class="text-dimmed"
        aria-hidden="true"
      >
        ·
      </span>

      <UTooltip :text="runSummary.dir">
        <span class="inline-flex items-center gap-1 text-toned truncate max-w-48">
          <UIcon
            name="i-tabler-folder"
            class="size-3.5 shrink-0 text-dimmed"
          />
          <span class="truncate">{{ folderLabel }}</span>
        </span>
      </UTooltip>

      <UTooltip
        v-if="runSummary.sharedCheckout"
        :text="SHARED_CHECKOUT_LABEL"
      >
        <UIcon
          name="i-tabler-alert-triangle"
          class="size-3.5 shrink-0 text-warning"
          aria-label="Shared checkout warning"
        />
      </UTooltip>

      <template v-if="runSummary.cardId">
        <span
          class="text-dimmed"
          aria-hidden="true"
        >
          ·
        </span>
        <UButton
          :label="cardLabel"
          icon="i-tabler-layout-kanban"
          size="xs"
          color="neutral"
          variant="link"
          class="p-0 max-w-48"
          :ui="{ label: 'truncate' }"
          @click="openCard(runSummary.cardId)"
        />
      </template>

      <span
        class="text-dimmed"
        aria-hidden="true"
      >
        ·
      </span>
      <span class="text-muted">{{ triggerText }}</span>

      <span
        class="text-dimmed"
        aria-hidden="true"
      >
        ·
      </span>
      <span class="tabular-nums text-muted">{{ elapsedText }}</span>

      <div class="ml-auto flex items-center gap-1">
        <UButton
          v-if="inFlight"
          label="Cancel"
          icon="i-tabler-player-stop"
          size="xs"
          color="neutral"
          variant="ghost"
          :loading="cancelling"
          @click="handleCancel(false)"
        />
        <UButton
          v-if="canKickBack"
          label="Kick back to In Progress"
          icon="i-tabler-arrow-back-up"
          size="xs"
          color="neutral"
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
          variant="ghost"
          :loading="rerunning"
          @click="handleRerun"
        />
      </div>
    </div>

    <!-- Per-check link tabs (zero badges) -->
    <div
      v-if="checkTabItems.length > 0"
      class="flex items-center justify-between gap-2 border-b border-default px-3 shrink-0"
    >
      <UTabs
        :model-value="selectedCheck?.name"
        :items="checkTabItems"
        :content="false"
        color="neutral"
        variant="link"
        size="xs"
        class="min-w-0"
        :ui="{ list: 'border-b-0' }"
        @update:model-value="(v: string | number) => selectCheck(String(v))"
      >
        <template #leading="{ item }">
          <UIcon
            :name="CHECK_STATUS_META[item.status].icon"
            class="size-3.5 shrink-0"
            :class="[
              colorClassFor(CHECK_STATUS_META[item.status].color),
              CHECK_STATUS_META[item.status].spin ? 'animate-spin' : ''
            ]"
          />
        </template>
        <template #trailing="{ item }">
          <span
            v-if="item.failureCount > 0"
            class="text-xs tabular-nums text-error"
          >
            ({{ item.failureCount }})
          </span>
          <span
            v-else-if="item.durationMs !== undefined"
            class="text-xs tabular-nums text-dimmed"
          >
            {{ formatDuration(item.durationMs) }}
          </span>
        </template>
      </UTabs>

      <div
        v-if="selectedCheck"
        class="flex items-center gap-2 shrink-0 text-xs text-dimmed"
      >
        <UTooltip
          v-if="selectedCheck.command"
          :text="selectedCheck.command"
        >
          <code class="hidden @lg:inline max-w-56 truncate font-mono text-xs text-dimmed">
            $ {{ selectedCheck.command }}
          </code>
        </UTooltip>
        <span
          v-if="streaming"
          class="inline-flex items-center gap-1 text-xs text-info"
        >
          <span class="size-1.5 rounded-full bg-info animate-pulse" />
          Live
        </span>
      </div>
    </div>

    <!-- Distilled overview strip: extracted metrics, proportion bar, exit code, note -->
    <div
      v-if="selectedCheck && hasOverviewStrip"
      class="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-default bg-elevated/30 px-3 py-1.5 text-xs shrink-0"
    >
      <template
        v-for="(item, idx) in distilled.highlights"
        :key="item.label"
      >
        <span
          v-if="idx > 0"
          class="text-dimmed"
          aria-hidden="true"
        >
          ·
        </span>
        <span :class="highlightToneClass(item.tone)">
          {{ item.label }}
        </span>
      </template>

      <!-- Slim visual pass/fail/skip proportion bar for test runs -->
      <div
        v-if="testBar"
        class="flex h-1.5 w-24 overflow-hidden rounded-full bg-elevated"
        :aria-label="testBar.ariaLabel"
      >
        <div
          v-if="testBar.passedPct > 0"
          class="h-full bg-success"
          :style="{ width: `${testBar.passedPct}%` }"
        />
        <div
          v-if="testBar.failedPct > 0"
          class="h-full bg-error"
          :style="{ width: `${testBar.failedPct}%` }"
        />
        <div
          v-if="testBar.skippedPct > 0"
          class="h-full bg-dimmed/40"
          :style="{ width: `${testBar.skippedPct}%` }"
        />
      </div>

      <span
        v-if="selectedCheck.exitCode !== null && selectedCheck.exitCode !== 0"
        class="text-dimmed tabular-nums"
      >
        exit {{ selectedCheck.exitCode }}
      </span>
      <span
        v-if="selectedCheck.durationMs !== undefined"
        class="text-dimmed tabular-nums"
      >
        {{ formatDuration(selectedCheck.durationMs) }}
      </span>
      <span
        v-if="selectedCheck.note"
        class="text-warning"
      >
        {{ selectedCheck.note }}
      </span>
    </div>

    <!-- Main body: file-grouped failures + structured output log -->
    <div class="flex flex-1 min-h-0 flex-col overflow-hidden">
      <!-- Structured failures grouped by file -->
      <div
        v-if="selectedCheck && (failureGroups.length > 0 || selectedCheck.summary?.length)"
        class="max-h-56 overflow-y-auto border-b border-default px-3 py-2 shrink-0 space-y-2.5"
      >
        <template v-if="failureGroups.length > 0">
          <div class="flex items-center justify-between text-xs">
            <span class="font-medium text-error">
              {{ selectedCheck.failureCount }}
              {{ selectedCheck.failureCount === 1 ? 'failure' : 'failures' }}
              <span
                v-if="selectedCheck.failureCount > selectedCheck.failures.length"
                class="font-normal text-muted"
              >
                (showing first {{ selectedCheck.failures.length }})
              </span>
            </span>
          </div>

          <div
            v-for="group in failureGroups"
            :key="group.file ?? '__general__'"
            class="space-y-1"
          >
            <div
              v-if="group.file"
              class="flex items-center gap-1.5 text-xs text-highlighted"
            >
              <UIcon
                name="i-tabler-file-code"
                class="size-3.5 shrink-0 text-dimmed"
              />
              <span class="font-mono truncate">{{ group.file }}</span>
              <span class="text-dimmed tabular-nums">({{ group.failures.length }})</span>
            </div>

            <div
              v-for="(failure, idx) in group.failures"
              :key="idx"
              class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs"
              :class="group.file ? 'pl-5' : ''"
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
              <span
                v-if="failure.code"
                class="font-mono text-dimmed shrink-0"
              >
                {{ failure.code }}
              </span>
              <span
                v-if="failure.test"
                class="font-medium text-highlighted"
              >
                {{ failure.test }}
              </span>
              <span class="text-toned break-words">
                {{ failure.message }}
              </span>
            </div>
          </div>
        </template>

        <div
          v-else-if="selectedCheck.summary?.length"
          class="space-y-0.5 font-mono text-xs text-toned"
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

      <!-- Structured log toolbar -->
      <div
        v-if="selectedCheck"
        class="flex flex-wrap items-center gap-2 border-b border-default px-3 py-1 text-xs shrink-0"
      >
        <div class="flex items-center gap-2">
          <button
            type="button"
            class="cursor-pointer transition-colors"
            :class="
              logFilter === 'all' ? 'font-medium text-highlighted' : 'text-muted hover:text-default'
            "
            @click="logFilter = 'all'"
          >
            Output
            <span
              v-if="distilled.lines.length > 0"
              class="text-dimmed tabular-nums"
            >
              ({{ visibleLines.length }})
            </span>
          </button>
          <button
            v-if="issueLineCount > 0"
            type="button"
            class="cursor-pointer transition-colors"
            :class="
              logFilter === 'issues' ? 'font-medium text-error' : 'text-muted hover:text-default'
            "
            @click="logFilter = 'issues'"
          >
            Issues
            <span class="tabular-nums">({{ issueLineCount }})</span>
          </button>
        </div>

        <button
          v-if="distilled.noiseLineCount > 0 && logFilter === 'all'"
          type="button"
          class="text-xs text-dimmed hover:text-default transition-colors cursor-pointer"
          @click="hideNoise = !hideNoise"
        >
          {{
            hideNoise
              ? `${distilled.noiseLineCount} noisy ${distilled.noiseLineCount === 1 ? 'line' : 'lines'} hidden · Show`
              : 'Hide boilerplate'
          }}
        </button>

        <div class="ml-auto flex items-center gap-1.5">
          <UInput
            v-if="distilled.lines.length > 0"
            v-model="logQuery"
            icon="i-tabler-search"
            size="xs"
            variant="none"
            placeholder="Filter output…"
            aria-label="Filter check output"
            class="w-36"
          />
          <UButton
            :label="copied ? 'Copied' : 'Copy'"
            :icon="copied ? 'i-tabler-check' : 'i-tabler-copy'"
            size="xs"
            color="neutral"
            variant="ghost"
            :disabled="!rawOutput"
            @click="handleCopyLog"
          />
        </div>
      </div>

      <!-- Classified, scannable log output -->
      <div
        ref="logEl"
        role="log"
        data-check-log
        class="flex-1 min-h-0 overflow-auto py-1.5 font-mono text-xs leading-5"
      >
        <div
          v-if="visibleLines.length > 0"
          class="min-w-0"
        >
          <div
            v-for="line in visibleLines"
            :key="line.lineNumber"
            class="flex items-start px-3 hover:bg-elevated/40"
            :class="logLineRowClass(line.kind)"
          >
            <span class="w-9 shrink-0 pr-3 text-right tabular-nums text-dimmed select-none">
              {{ line.lineNumber }}
            </span>
            <span class="min-w-0 flex-1 whitespace-pre-wrap break-words select-text">
              <template v-if="line.fileRef">
                <span>{{ line.text.slice(0, line.fileRef.start) }}</span>
                <button
                  type="button"
                  class="underline decoration-dotted underline-offset-2 text-primary hover:text-highlighted cursor-pointer"
                  @click="openInlineRef(line.fileRef)"
                >
                  {{ line.fileRef.raw }}
                </button>
                <span>{{ line.text.slice(line.fileRef.end) }}</span>
              </template>
              <template v-else>{{ line.text || ' ' }}</template>
            </span>
          </div>
        </div>
        <div
          v-else
          class="px-3 py-2 font-sans text-xs text-muted"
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
  triggerLabel,
  type SemanticBadgeColor
} from './checksFormat'
import {
  distillCheckLog,
  groupFailuresByFile,
  type InlineFileRef,
  type LogLineKind
} from './checkLogDistill'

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
const logFilter = ref<'all' | 'issues'>('all')
const hideNoise = ref(true)
const logQuery = ref('')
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

interface CheckTabItem {
  label: string
  value: string
  status: CheckResultStatus
  durationMs?: number
  failureCount: number
}

const checkTabItems = computed<CheckTabItem[]>(() =>
  checksList.value.map((c) => ({
    label: c.name,
    value: c.name,
    status: c.status,
    durationMs: c.durationMs,
    failureCount: c.failureCount
  }))
)

const selectedCheck = computed<CheckResult | null>(
  () =>
    checksList.value.find((c) => c.name === selectedCheckName.value) ?? checksList.value[0] ?? null
)

const failureGroups = computed(() =>
  selectedCheck.value ? groupFailuresByFile(selectedCheck.value.failures) : []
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
  logFilter.value = 'all'
  logQuery.value = ''
}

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

function highlightToneClass(tone: 'neutral' | 'success' | 'warning' | 'error'): string {
  switch (tone) {
    case 'success':
      return 'text-success font-medium'
    case 'error':
      return 'text-error font-medium'
    case 'warning':
      return 'text-warning'
    default:
      return 'text-highlighted font-medium'
  }
}

function logLineRowClass(kind: LogLineKind): string {
  switch (kind) {
    case 'error':
      return 'border-l-2 border-error/70 bg-error/5 text-error'
    case 'diff-del':
      return 'border-l-2 border-error/50 bg-error/10 text-error'
    case 'diff-add':
      return 'border-l-2 border-success/50 bg-success/10 text-success'
    case 'warning':
      return 'border-l-2 border-warning/60 text-warning'
    case 'heading':
      return 'text-highlighted font-medium'
    case 'pass':
      return 'text-toned'
    case 'noise':
      return 'text-dimmed'
    default:
      return 'text-toned'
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

const rawOutput = computed(() => {
  const name = selectedCheck.value?.name
  if (!name) return ''
  const raw =
    streaming.value || (inFlight.value && liveOutput.value)
      ? liveOutput.value
      : (detail.value?.run.id === props.runSummary.id ? detail.value.tails[name] : '') || ''
  return stripAnsi(raw)
})

const distilled = computed(() => distillCheckLog(rawOutput.value, selectedCheck.value))

const issueLineCount = computed(
  () => distilled.value.errorLineCount + distilled.value.warningLineCount
)

const visibleLines = computed(() => {
  const q = logQuery.value.trim().toLowerCase()
  return distilled.value.lines.filter((line) => {
    if (logFilter.value === 'issues') {
      if (
        line.kind !== 'error' &&
        line.kind !== 'warning' &&
        line.kind !== 'diff-add' &&
        line.kind !== 'diff-del'
      ) {
        return false
      }
    } else if (hideNoise.value && line.kind === 'noise') {
      return false
    }
    if (q && !line.text.toLowerCase().includes(q)) return false
    return true
  })
})

const testBar = computed(() => {
  const tc = distilled.value.testCounts
  if (!tc) return null
  const passed = tc.testsPassed ?? tc.filesPassed ?? 0
  const failed = tc.testsFailed ?? tc.filesFailed ?? 0
  const skipped = tc.testsSkipped ?? tc.filesSkipped ?? 0
  const total = tc.testsTotal ?? tc.filesTotal ?? passed + failed + skipped
  if (total <= 0) return null
  return {
    passedPct: Math.round((passed / total) * 100),
    failedPct: Math.round((failed / total) * 100),
    skippedPct: Math.round((skipped / total) * 100),
    ariaLabel: `${passed} passed, ${failed} failed, ${skipped} skipped of ${total}`
  }
})

const hasOverviewStrip = computed(
  () =>
    distilled.value.highlights.length > 0 ||
    !!testBar.value ||
    (selectedCheck.value?.exitCode !== null && selectedCheck.value?.exitCode !== 0) ||
    !!selectedCheck.value?.note
)

const emptyOutputMessage = computed(() => {
  if (logQuery.value.trim()) return 'No output lines match that filter.'
  if (logFilter.value === 'issues') return 'No error or warning lines in this output.'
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
    logFilter.value = 'all'
    logQuery.value = ''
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

function openInlineRef(refInfo: InlineFileRef): void {
  void editorPanel.openFile(refInfo.file, {
    line: refInfo.line,
    column: refInfo.column,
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
  if (!rawOutput.value) return
  try {
    const ok = await copyToClipboard(rawOutput.value)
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
