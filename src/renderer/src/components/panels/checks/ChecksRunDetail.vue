<template>
  <div class="flex h-full min-h-0 flex-col overflow-hidden">
    <!-- Hero header: InsightsDetailPane / WellbeingPanel motif -->
    <div class="flex flex-col gap-1.5 border-b border-default px-4 py-3 shrink-0">
      <div class="flex items-center gap-2 min-w-0">
        <span
          class="size-2 rounded-full shrink-0"
          :class="runDotClass"
        />
        <h2 class="type-panel-title text-highlighted truncate">
          {{ heroTitle }}
        </h2>
        <span
          class="text-xs font-medium shrink-0"
          :class="runStatusTextClass"
        >
          {{ statusMeta.label }}
        </span>

        <div class="ml-auto flex items-center gap-1 shrink-0">
          <UButton
            v-if="inFlight"
            label="Cancel"
            icon="i-tabler-player-stop"
            size="xs"
            color="neutral"
            variant="subtle"
            :disabled="cancelling"
            @click="handleCancel(false)"
          />
          <UButton
            v-if="canKickBack"
            label="Kick back to In Progress"
            icon="i-tabler-arrow-back-up"
            size="xs"
            color="neutral"
            variant="subtle"
            :disabled="kickingBack"
            @click="handleKickBack"
          />
          <UButton
            v-if="!inFlight"
            label="Re-run"
            icon="i-tabler-player-play"
            size="xs"
            color="neutral"
            variant="subtle"
            :disabled="rerunning"
            @click="handleRerun"
          />
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
        <UTooltip :text="runSummary.dir">
          <span class="inline-flex items-center gap-1 text-toned truncate max-w-64">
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
          <span class="inline-flex items-center gap-1 text-warning">
            <UIcon
              name="i-tabler-alert-triangle"
              class="size-3.5 shrink-0"
            />
            <span>Shared checkout</span>
          </span>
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
            class="p-0 max-w-56"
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
        <span>{{ triggerText }}</span>

        <span
          class="text-dimmed"
          aria-hidden="true"
        >
          ·
        </span>
        <span class="tabular-nums">{{ elapsedText }}</span>
      </div>
    </div>

    <!-- Per-check summary cards (WellbeingPanel stat-card motif, doubles as check selector) -->
    <div
      v-if="checksList.length > 0"
      class="border-b border-default px-4 py-2.5 shrink-0"
    >
      <div
        class="grid gap-2"
        :style="{
          gridTemplateColumns: `repeat(${Math.min(checksList.length, 4)}, minmax(0, 1fr))`
        }"
        role="tablist"
        aria-label="Checks in run"
      >
        <button
          v-for="chk in checksList"
          :key="chk.name"
          type="button"
          role="tab"
          :aria-selected="selectedCheck?.name === chk.name"
          class="flex flex-col gap-1 rounded-lg border px-3 py-2 text-left transition-colors cursor-pointer min-w-0 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primary"
          :class="
            selectedCheck?.name === chk.name
              ? 'border-accented bg-elevated'
              : 'border-default bg-elevated/30 hover:bg-elevated/60'
          "
          @click="selectCheck(chk.name)"
        >
          <div class="flex items-center gap-1.5 min-w-0">
            <span
              class="size-1.5 rounded-full shrink-0"
              :class="checkDotClass(chk.status)"
            />
            <span class="type-item-title text-highlighted truncate flex-1">
              {{ chk.name }}
            </span>
            <span
              v-if="chk.durationMs !== undefined"
              class="text-xs tabular-nums text-dimmed shrink-0"
            >
              {{ formatDuration(chk.durationMs) }}
            </span>
          </div>

          <div
            class="text-xs truncate"
            :class="checkCardSubtitle(chk).toneClass"
          >
            {{ checkCardSubtitle(chk).text }}
          </div>
        </button>
      </div>
    </div>

    <!-- Selected check inspector body -->
    <div class="flex flex-1 min-h-0 flex-col overflow-hidden">
      <!-- Structured failures card (grouped by file) -->
      <div
        v-if="selectedCheck && (failureGroups.length > 0 || selectedCheck.summary?.length)"
        class="max-h-56 overflow-y-auto border-b border-default px-4 py-3 shrink-0"
      >
        <div class="rounded-lg border border-default bg-elevated/30 p-3 space-y-2.5">
          <template v-if="failureGroups.length > 0">
            <div class="flex items-center justify-between text-xs">
              <span class="type-section-label text-error">
                {{ selectedCheck.failureCount }}
                {{ selectedCheck.failureCount === 1 ? 'Failure' : 'Failures' }}
              </span>
              <span
                v-if="selectedCheck.failureCount > selectedCheck.failures.length"
                class="text-dimmed"
              >
                Showing first {{ selectedCheck.failures.length }}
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
      </div>

      <!-- Distilled log toolbar: Output/Issues tabs, test ratio bar, boilerplate fold, search, copy -->
      <div
        v-if="selectedCheck"
        class="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-default px-4 py-1 text-xs shrink-0"
      >
        <UTabs
          v-model="logFilter"
          :items="logTabItems"
          :content="false"
          color="neutral"
          variant="link"
          size="xs"
          :ui="{ list: 'border-b-0' }"
        />

        <!-- Distilled highlights + slim test proportion bar -->
        <div
          v-if="distilled.highlights.length > 0"
          class="hidden @md:flex items-center gap-2 text-xs"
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
          <div
            v-if="testBar"
            class="flex h-1.5 w-20 overflow-hidden rounded-full bg-elevated"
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
          <UTooltip
            v-if="selectedCheck.command"
            :text="selectedCheck.command"
          >
            <code class="hidden @xl:inline max-w-44 truncate font-mono text-xs text-dimmed">
              $ {{ selectedCheck.command }}
            </code>
          </UTooltip>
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
            :disabled="distilled.lines.length === 0"
            @click="handleCopyLog"
          />
        </div>
      </div>

      <!-- Virtualized structured log viewport (O(1) DOM nodes regardless of log length) -->
      <div
        ref="logEl"
        role="log"
        data-check-log
        class="flex-1 min-h-0 overflow-auto font-mono text-xs"
      >
        <div
          v-if="distilled.truncatedLines > 0"
          class="border-b border-default bg-elevated/30 px-4 py-1 font-sans text-xs text-dimmed"
        >
          Showing latest {{ distilled.lines.length.toLocaleString() }} lines ({{
            distilled.truncatedLines.toLocaleString()
          }}
          earlier lines trimmed)
        </div>

        <div
          v-if="visibleLines.length > 0"
          class="relative w-full"
          :style="{ height: `${totalLogHeight}px` }"
        >
          <div :style="{ transform: `translateY(${virtualOffsetY}px)` }">
            <div
              v-for="line in renderedLines"
              :key="line.lineNumber"
              class="flex h-5 items-center px-4 hover:bg-elevated/40 overflow-hidden"
              :class="logLineRowClass(line.kind)"
            >
              <span class="w-10 shrink-0 pr-3 text-right tabular-nums text-dimmed select-none">
                {{ line.lineNumber }}
              </span>
              <span class="min-w-0 flex-1 truncate whitespace-pre select-text">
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
        </div>
        <div
          v-else
          class="px-4 py-3 font-sans text-xs text-muted"
        >
          {{ emptyOutputMessage }}
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useVirtualizer } from '@tanstack/vue-virtual'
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
  triggerLabel
} from './checksFormat'
import {
  IncrementalLogDistiller,
  distillCheckLog,
  groupFailuresByFile,
  type DistilledLog,
  type InlineFileRef,
  type LogLineKind
} from './checkLogDistill'

const LOG_ROW_HEIGHT = 20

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
const streaming = ref(false)
const cancelling = ref(false)
const kickingBack = ref(false)
const rerunning = ref(false)
const copied = ref(false)
const logFilter = ref<'all' | 'issues'>('all')
const hideNoise = ref(true)
const logQuery = ref('')
const logEl = ref<HTMLElement | null>(null)

// Incremental O(1)-per-chunk distiller + rAF-batched snapshot trigger so live test runs stay 60fps.
const distiller = new IncrementalLogDistiller()
const distilled = shallowRef<DistilledLog>(distiller.snapshot())

let unsubscribeLog: (() => void) | null = null
let copiedTimer: ReturnType<typeof setTimeout> | null = null
let rafId: number | null = null
let pendingAutoScroll = false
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
const heroTitle = computed(() => cardLabel.value || folderLabel.value)

const runDotClass = computed(() => {
  switch (props.runSummary.status) {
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

const runStatusTextClass = computed(() => {
  switch (props.runSummary.status) {
    case 'passed':
      return 'text-success'
    case 'failed':
      return 'text-error'
    case 'cancelled':
      return 'text-warning'
    case 'running':
      return 'text-info'
    default:
      return 'text-muted'
  }
})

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

const failureGroups = computed(() =>
  selectedCheck.value ? groupFailuresByFile(selectedCheck.value.failures) : []
)

// Cached lightweight summaries for non-selected checks from persisted tails.
const perCheckHighlights = computed(() => {
  const map = new Map<string, string>()
  const tails = detail.value?.run.id === props.runSummary.id ? detail.value.tails : null
  if (!tails) return map
  for (const chk of checksList.value) {
    if (chk.name === selectedCheck.value?.name) continue
    const tail = tails[chk.name]
    if (!tail) continue
    const summary = distillCheckLog(tail, chk).highlights
    if (summary.length > 0) map.set(chk.name, summary.map((h) => h.label).join(' · '))
  }
  return map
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

function checkCardSubtitle(chk: CheckResult): { text: string; toneClass: string } {
  if (chk.name === selectedCheck.value?.name && distilled.value.highlights.length > 0) {
    const first = distilled.value.highlights[0]
    return {
      text: distilled.value.highlights.map((h) => h.label).join(' · '),
      toneClass:
        first.tone === 'error'
          ? 'text-error'
          : first.tone === 'warning'
            ? 'text-warning'
            : 'text-muted'
    }
  }
  if (chk.failureCount > 0) {
    const files = new Set(chk.failures.map((f) => f.file).filter(Boolean)).size
    return {
      text:
        files > 0
          ? `${chk.failureCount} ${chk.failureCount === 1 ? 'error' : 'errors'} · ${files} ${files === 1 ? 'file' : 'files'}`
          : `${chk.failureCount} ${chk.failureCount === 1 ? 'failure' : 'failures'}`,
      toneClass: 'text-error'
    }
  }
  const cached = perCheckHighlights.value.get(chk.name)
  if (cached) return { text: cached, toneClass: 'text-muted' }
  if (chk.note) return { text: chk.note, toneClass: 'text-warning' }
  return {
    text: CHECK_STATUS_META[chk.status].label,
    toneClass: chk.status === 'running' ? 'text-info' : 'text-dimmed'
  }
}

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
    case 'noise':
      return 'text-dimmed'
    default:
      return 'text-toned'
  }
}

function cancelScheduledFlush(): void {
  if (rafId !== null) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
  pendingAutoScroll = false
}

function isScrolledNearBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight < 48
}

function flushDistilledNow(autoScroll: boolean): void {
  distilled.value = distiller.snapshot(selectedCheck.value)
  if (autoScroll && logEl.value) {
    void nextTick(() => {
      if (logEl.value) logEl.value.scrollTop = logEl.value.scrollHeight
    })
  }
}

function scheduleDistilledFlush(autoScroll: boolean): void {
  if (autoScroll) pendingAutoScroll = true
  if (rafId !== null) return
  rafId = requestAnimationFrame(() => {
    rafId = null
    const scroll = pendingAutoScroll
    pendingAutoScroll = false
    flushDistilledNow(scroll)
  })
}

function stopLogSubscription(): void {
  subSeq++
  cancelScheduledFlush()
  if (unsubscribeLog) {
    unsubscribeLog()
    unsubscribeLog = null
  }
  streaming.value = false
}

function loadStaticTail(): void {
  if (streaming.value) return
  const name = selectedCheck.value?.name
  const tail =
    name && detail.value?.run.id === props.runSummary.id ? (detail.value.tails[name] ?? '') : ''
  distiller.reset(tail)
  flushDistilledNow(false)
}

async function fetchDetail(): Promise<void> {
  const seq = ++detailSeq
  const { pmRoot, id } = props.runSummary
  try {
    const loaded = await checksStore.getRunDetail(pmRoot, id)
    if (seq !== detailSeq) return
    detail.value = loaded
    if (!streaming.value) loadStaticTail()
  } catch (error) {
    if (seq !== detailSeq) return
    notifyError({ title: "Couldn't load check run details", error })
  }
}

async function syncLogSubscription(): Promise<void> {
  stopLogSubscription()
  const checkName = selectedCheckName.value
  if (!inFlight.value || !checkName) {
    loadStaticTail()
    return
  }

  const seq = ++subSeq
  const { pmRoot, id } = props.runSummary
  distiller.reset('')
  flushDistilledNow(false)
  try {
    const sub = await checksStore.subscribeLog(pmRoot, id, checkName, (payload) => {
      if (seq !== subSeq) return
      const el = logEl.value
      const stick = el ? isScrolledNearBottom(el) : true
      if (distiller.append(payload.chunk)) {
        scheduleDistilledFlush(stick)
      }
    })
    if (seq !== subSeq) {
      sub.unsubscribe()
      return
    }
    unsubscribeLog = sub.unsubscribe
    streaming.value = true
    distiller.reset(sub.snapshot)
    flushDistilledNow(true)
  } catch (error) {
    if (seq !== subSeq) return
    notifyError({ title: "Couldn't stream live check output", error })
  }
}

const issueLineCount = computed(
  () => distilled.value.errorLineCount + distilled.value.warningLineCount
)

const logTabItems = computed(() => [
  {
    label: distilled.value.lines.length > 0 ? `Output (${visibleLines.value.length})` : 'Output',
    value: 'all'
  },
  ...(issueLineCount.value > 0
    ? [{ label: `Issues (${issueLineCount.value})`, value: 'issues' }]
    : [])
])

const visibleLines = computed(() => {
  const q = logQuery.value.trim().toLowerCase()
  const all = distilled.value.lines
  if (logFilter.value === 'all' && !hideNoise.value && !q) return all
  return all.filter((line) => {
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

// Only mount the ~25 rows near the viewport (same pattern as HistoryPanel).
const logVirtualizer = useVirtualizer(
  computed(() => {
    void logEl.value
    return {
      count: visibleLines.value.length,
      getScrollElement: () => logEl.value,
      estimateSize: () => LOG_ROW_HEIGHT,
      getItemKey: (index: number) => visibleLines.value[index]?.lineNumber ?? index,
      overscan: 15,
      initialRect: { width: 800, height: 400 }
    }
  })
)

const virtualItems = computed(() => logVirtualizer.value.getVirtualItems())
const totalLogHeight = computed(() => logVirtualizer.value.getTotalSize())
const virtualOffsetY = computed(() => virtualItems.value[0]?.start ?? 0)
const renderedLines = computed(() => {
  if (virtualItems.value.length > 0) {
    return virtualItems.value
      .map((v) => visibleLines.value[v.index])
      .filter((line) => line !== undefined)
  }
  // Before ResizeObserver reports a non-zero height (initial paint / happy-dom), render only a bounded window.
  return visibleLines.value.slice(0, 60)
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
    logFilter.value = 'all'
    logQuery.value = ''
    void fetchDetail()
  },
  { immediate: true }
)

// Follow the currently running check while in flight unless the user picked another check,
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
  const text = distiller.toPlainText()
  if (!text) return
  try {
    const ok = await copyToClipboard(text)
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
