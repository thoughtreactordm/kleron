<template>
  <DockviewProviders>
    <div
      ref="rootEl"
      class="h-full flex flex-col overflow-hidden @container"
      :data-checks-mode="isWide ? 'wide' : 'slim'"
    >
      <PanelHeader>
        <div class="flex min-w-0 flex-1 items-center gap-3">
          <UButton
            v-if="!isWide && narrowShowDetail"
            label="Runs"
            icon="i-tabler-arrow-left"
            size="xs"
            color="neutral"
            variant="ghost"
            @click="narrowShowDetail = false"
          />
          <UTabs
            v-else
            v-model="filter"
            :items="FILTER_ITEMS"
            :content="false"
            color="neutral"
            variant="link"
            size="xs"
            :ui="{ list: 'border-b-0' }"
          />
          <span
            v-if="isWide && checksStore.inFlightRuns.length > 0"
            class="inline-flex items-center gap-1.5 text-xs text-muted truncate"
          >
            <span class="size-1.5 rounded-full bg-info animate-pulse shrink-0" />
            <span class="truncate">{{ inFlightLabel }}</span>
          </span>
        </div>
        <template #actions>
          <UButton
            icon="i-tabler-refresh"
            size="xs"
            color="neutral"
            variant="ghost"
            aria-label="Refresh checks history"
            :loading="checksStore.historyLoading"
            @click="refresh"
          />
          <UButton
            :label="isWide ? 'Run checks' : undefined"
            icon="i-tabler-player-play"
            size="xs"
            color="neutral"
            variant="ghost"
            aria-label="Run checks"
            :disabled="!checksStore.hasChecks || runningManual"
            @click="handleRunChecks"
          />
        </template>
      </PanelHeader>

      <PanelEmpty
        v-if="!appStore.currentProject"
        icon="i-tabler-shield-check"
        title="No project open"
        description="Open a project to view and run checks"
      />
      <PanelEmpty
        v-else-if="
          !checksStore.hasChecks && allSpaceRuns.length === 0 && !checksStore.historyLoading
        "
        icon="i-tabler-shield-check"
        title="No checks configured"
        :description="
          suggestion
            ? 'Auto-detected checks are ready, or ask an agent to generate .kleron/checks.json'
            : 'Add a .kleron/checks.json file or have an agent inspect this project and generate one'
        "
      >
        <template #action>
          <div class="flex flex-wrap items-center justify-center gap-2">
            <UButton
              v-if="suggestion"
              label="Set up checks"
              icon="i-tabler-list-check"
              size="xs"
              color="primary"
              variant="soft"
              @click="previewOpen = true"
            />
            <UButton
              label="Generate with agent"
              icon="i-tabler-sparkles"
              size="xs"
              :color="suggestion ? 'neutral' : 'primary'"
              :variant="suggestion ? 'subtle' : 'soft'"
              :loading="generating"
              @click="handleGenerateWithAgent"
            />
          </div>
        </template>
      </PanelEmpty>
      <PanelEmpty
        v-else-if="allSpaceRuns.length === 0 && !checksStore.historyLoading"
        icon="i-tabler-shield-check"
        title="No check runs yet"
        description="Run checks manually or move a card into In Review"
      >
        <template #action>
          <UButton
            label="Run checks"
            icon="i-tabler-player-play"
            size="xs"
            color="neutral"
            variant="subtle"
            @click="handleRunChecks"
          />
        </template>
      </PanelEmpty>

      <!-- Narrow fallback when no wider panel group exists to expand into -->
      <main
        v-else-if="!isWide && narrowShowDetail && selectedRun"
        class="flex-1 min-h-0 overflow-hidden"
      >
        <ChecksRunDetail
          :run-summary="selectedRun"
          :now-ms="nowMs"
        />
      </main>

      <!-- Slim mode (< 42rem): sidebar list only with enriched per-check rows; clicking expands into a wider group -->
      <aside
        v-else-if="!isWide"
        class="flex flex-1 min-h-0 flex-col overflow-y-auto p-2 gap-4"
        aria-label="Check runs"
      >
        <div
          v-if="filteredInFlight.length === 0 && filteredHistory.length === 0"
          class="flex flex-1 flex-col items-center justify-center gap-2 py-8 text-center text-xs text-muted"
        >
          <span>No runs match this filter</span>
          <UButton
            label="Show all"
            size="xs"
            color="neutral"
            variant="ghost"
            @click="filter = 'all'"
          />
        </div>

        <section
          v-if="filteredInFlight.length > 0"
          class="space-y-1.5"
          aria-label="In flight runs"
        >
          <div class="flex items-center justify-between px-1 pb-0.5">
            <span class="type-section-label text-dimmed">In Flight</span>
            <span class="text-xs tabular-nums text-dimmed">{{ filteredInFlight.length }}</span>
          </div>
          <ChecksRunRow
            v-for="run in filteredInFlight"
            :key="run.id"
            :run="run"
            :selected="selectedRun?.id === run.id"
            :now-ms="nowMs"
            :slim="true"
            :card-title="cardTitleOf(run.cardId)"
            :can-kick-back="canKickBackRun(run)"
            :cancelling="cancellingIds.has(run.id)"
            @select="selectRun"
            @cancel="handleCancelRow"
            @open-card="openInBoard"
          />
        </section>

        <section
          v-if="filteredHistory.length > 0"
          class="space-y-1.5"
          aria-label="Run history"
        >
          <div class="flex items-center justify-between px-1 pb-0.5">
            <span class="type-section-label text-dimmed">History</span>
            <span class="text-xs tabular-nums text-dimmed">{{ filteredHistory.length }}</span>
          </div>
          <ChecksRunRow
            v-for="run in filteredHistory"
            :key="run.id"
            :run="run"
            :selected="selectedRun?.id === run.id"
            :now-ms="nowMs"
            :slim="true"
            :card-title="cardTitleOf(run.cardId)"
            @select="selectRun"
            @open-card="openInBoard"
          />
        </section>
      </aside>

      <!-- Wide mode (>= 42rem): master-detail split -->
      <div
        v-else
        class="flex flex-1 min-h-0 overflow-hidden"
      >
        <aside
          class="flex w-72 shrink-0 flex-col border-r border-default overflow-y-auto p-2 gap-4"
          aria-label="Check runs"
        >
          <div
            v-if="filteredInFlight.length === 0 && filteredHistory.length === 0"
            class="flex flex-1 flex-col items-center justify-center gap-2 py-8 text-center text-xs text-muted"
          >
            <span>No runs match this filter</span>
            <UButton
              label="Show all"
              size="xs"
              color="neutral"
              variant="ghost"
              @click="filter = 'all'"
            />
          </div>

          <section
            v-if="filteredInFlight.length > 0"
            class="space-y-1.5"
            aria-label="In flight runs"
          >
            <div class="flex items-center justify-between px-1 pb-0.5">
              <span class="type-section-label text-dimmed">In Flight</span>
              <span class="text-xs tabular-nums text-dimmed">{{ filteredInFlight.length }}</span>
            </div>
            <ChecksRunRow
              v-for="run in filteredInFlight"
              :key="run.id"
              :run="run"
              :selected="selectedRun?.id === run.id"
              :now-ms="nowMs"
              :card-title="cardTitleOf(run.cardId)"
              :can-kick-back="canKickBackRun(run)"
              :cancelling="cancellingIds.has(run.id)"
              @select="selectRun"
              @cancel="handleCancelRow"
              @open-card="openInBoard"
            />
          </section>

          <section
            v-if="filteredHistory.length > 0"
            class="space-y-1.5"
            aria-label="Run history"
          >
            <div class="flex items-center justify-between px-1 pb-0.5">
              <span class="type-section-label text-dimmed">History</span>
              <span class="text-xs tabular-nums text-dimmed">{{ filteredHistory.length }}</span>
            </div>
            <ChecksRunRow
              v-for="run in filteredHistory"
              :key="run.id"
              :run="run"
              :selected="selectedRun?.id === run.id"
              :now-ms="nowMs"
              :card-title="cardTitleOf(run.cardId)"
              @select="selectRun"
              @open-card="openInBoard"
            />
          </section>
        </aside>

        <main class="flex-1 min-w-0 overflow-hidden">
          <ChecksRunDetail
            v-if="selectedRun"
            :run-summary="selectedRun"
            :now-ms="nowMs"
          />
          <PanelEmpty
            v-else
            icon="i-tabler-shield-check"
            title="Select a check run"
            description="Choose a run from the list to inspect its checks, failures, and output"
          />
        </main>
      </div>
      <ChecksSetupModal
        v-model:open="previewOpen"
        :suggestion="suggestion"
        :writing="writing"
        @accept="handleAcceptSuggestion"
      />
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import type { CheckRunSummary, ChecksSuggestion } from '@shared/checks'
import { useAppStore } from '@renderer/stores/app'
import { useChecksStore } from '@renderer/stores/checks'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useLayoutStore } from '@renderer/stores/layout'
import { useChecksSetup } from '@renderer/composables/useChecksSetup'
import { useKanbanCardActions } from '@renderer/composables/useKanbanCardActions'
import { notifyError } from '@renderer/utils/notifyError'
import ChecksSetupModal from '@renderer/components/shared/ChecksSetupModal.vue'
import DockviewProviders from '../DockviewProviders.vue'
import PanelEmpty from '../_shared/PanelEmpty.vue'
import PanelHeader from '../_shared/PanelHeader.vue'
import ChecksRunRow from './ChecksRunRow.vue'
import ChecksRunDetail from './ChecksRunDetail.vue'

type RunFilter = 'all' | 'card' | 'failed'

const FILTER_ITEMS = [
  { label: 'All', value: 'all' },
  { label: 'Card', value: 'card' },
  { label: 'Failed', value: 'failed' }
]

// Match AgentsPanel (D1): wide split layout from 42rem of panel width (`@2xl`).
const WIDE_MIN_REM = 42

const appStore = useAppStore()
const checksStore = useChecksStore()
const kanbanStore = useKanbanStore()
const layoutStore = useLayoutStore()
const { openInBoard } = useKanbanCardActions()
const { writing, generating, loadSuggestion, acceptSuggestion, generateChecksWithAgent } =
  useChecksSetup()

const suggestion = ref<ChecksSuggestion | null>(null)
const previewOpen = ref(false)
let suggestionProbeSeq = 0

const rootEl = ref<HTMLElement>()
const isWide = ref(true)
const narrowShowDetail = ref(false)

function wideMinPx(): number {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  return WIDE_MIN_REM * rem
}

useResizeObserver(rootEl, ([entry]) => {
  const width = entry.contentRect.width
  // Ignore detached / zero-size layout (hidden tab or test environment) so we don't flash slim.
  if (width <= 0) return
  isWide.value = width >= wideMinPx()
})

watch(isWide, (wide) => {
  if (wide) narrowShowDetail.value = false
})

const filter = ref<RunFilter>('all')
const nowMs = ref(Date.now())
const runningManual = ref(false)
const cancellingIds = ref(new Set<string>())

let clockTimer: ReturnType<typeof setInterval> | null = null

function matchesFilter(run: CheckRunSummary): boolean {
  if (filter.value === 'card') return !!run.cardId
  if (filter.value === 'failed') return run.status === 'failed'
  return true
}

const allSpaceRuns = computed(() => [...checksStore.inFlightRuns, ...checksStore.historyRuns])

const filteredInFlight = computed(() => checksStore.inFlightRuns.filter(matchesFilter))
const filteredHistory = computed(() => checksStore.historyRuns.filter(matchesFilter))

const inFlightLabel = computed(() => {
  const running = checksStore.inFlightRuns.filter((r) => r.status === 'running').length
  const queued = checksStore.inFlightRuns.length - running
  if (running > 0 && queued > 0) return `${running} running · ${queued} queued`
  if (running > 0) return `${running} running`
  return `${queued} queued`
})

const selectedRun = computed<CheckRunSummary | null>(() => {
  const id = checksStore.selectedRunId
  if (id) {
    const direct = allSpaceRuns.value.find((r) => r.id === id)
    if (direct) return direct
    const fromMap = checksStore.runs[id]
    if (fromMap && fromMap.pmRoot === checksStore.pmRoot) return fromMap
  }
  return filteredInFlight.value[0] ?? filteredHistory.value[0] ?? allSpaceRuns.value[0] ?? null
})

function cardTitleOf(cardId: string | null): string | null {
  if (!cardId) return null
  return kanbanStore.cardByTaskId(cardId)?.title ?? null
}

function canKickBackRun(run: CheckRunSummary): boolean {
  if (!run.cardId) return false
  if (run.trigger && run.trigger !== 'verify') return false
  return kanbanStore.cardByTaskId(run.cardId)?.status === 'in-review'
}

function selectRun(runId: string): void {
  checksStore.selectedRunId = runId
  if (!isWide.value) {
    const moved = layoutStore.expandPanelToWiderGroup('checks', wideMinPx())
    if (!moved) narrowShowDetail.value = true
  }
}

async function refresh(): Promise<void> {
  await checksStore.loadHistory()
}

async function handleRunChecks(): Promise<void> {
  runningManual.value = true
  try {
    await checksStore.runAndReport()
  } finally {
    runningManual.value = false
  }
}

async function handleAcceptSuggestion(): Promise<void> {
  if (await acceptSuggestion()) {
    previewOpen.value = false
    suggestion.value = null
  }
}

function handleGenerateWithAgent(): void {
  // generateChecksWithAgent reports its own failures.
  void generateChecksWithAgent()
}

async function handleCancelRow(run: CheckRunSummary, kickBack = false): Promise<void> {
  const next = new Set(cancellingIds.value)
  next.add(run.id)
  cancellingIds.value = next
  try {
    await checksStore.cancelRun(run.pmRoot, run.id, { kickBack })
  } catch (error) {
    notifyError({ title: "Couldn't cancel the check run", error })
  } finally {
    const after = new Set(cancellingIds.value)
    after.delete(run.id)
    cancellingIds.value = after
  }
}

// Live UI clock ticks once per second ONLY while at least one run is in flight.
watch(
  () => checksStore.inFlightRuns.length > 0,
  (active) => {
    if (active) {
      nowMs.value = Date.now()
      clockTimer ??= setInterval(() => {
        nowMs.value = Date.now()
      }, 1000)
    } else if (clockTimer) {
      clearInterval(clockTimer)
      clockTimer = null
    }
  },
  { immediate: true }
)

watch(
  () => checksStore.pmRoot,
  (root) => {
    if (root) void checksStore.loadHistory()
  },
  { immediate: true }
)

watch(
  [() => appStore.currentProject?.path, () => checksStore.hasChecks] as const,
  ([root, hasChecks]) => {
    const seq = ++suggestionProbeSeq
    if (!root || hasChecks) {
      suggestion.value = null
      previewOpen.value = false
      return
    }
    void loadSuggestion({ ignoreDismissed: true }).then((next) => {
      if (seq === suggestionProbeSeq) suggestion.value = next
    })
  },
  { immediate: true }
)

onMounted(() => {
  void kanbanStore.ensureLoaded()
})

onBeforeUnmount(() => {
  if (clockTimer) {
    clearInterval(clockTimer)
    clockTimer = null
  }
})
</script>
