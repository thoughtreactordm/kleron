<template>
  <div class="space-y-3">
    <p class="text-xs text-muted">
      Runs the same prompt on each model you pick, one at a time, so you can compare speed and
      answers.
    </p>
    <UFormField
      label="Task"
      description="A preset prompt every selected model runs."
    >
      <USelect
        v-model="abPresetId"
        :items="AB_PRESET_ITEMS"
        value-key="value"
        class="w-64"
      />
    </UFormField>
    <UFormField
      label="Models"
      :description="modelsNote"
    >
      <USelectMenu
        v-model="abModels"
        :items="abModelItems"
        value-key="value"
        multiple
        placeholder="Pick models to compare"
        class="w-64"
      />
    </UFormField>
    <UFormField label="Context window">
      <USelect
        v-model="abCtx"
        :items="AB_CTX_ITEMS"
        value-key="value"
        class="w-40"
      />
    </UFormField>
    <UFormField
      label="Blind labels"
      description="Hide the model names until you reveal them."
    >
      <USwitch v-model="abBlind" />
    </UFormField>
    <div class="flex items-center gap-2">
      <UButton
        v-if="!abRunning"
        label="Run A/B test"
        icon="i-tabler-player-play"
        size="sm"
        :loading="abRunning"
        :disabled="abModels.length === 0"
        @click="runAb"
      />
      <UButton
        v-else
        label="Abort"
        icon="i-tabler-player-stop"
        color="error"
        size="sm"
        @click="abortAb"
      />
      <span
        v-if="abProgressNote"
        class="text-xs text-muted"
      >
        {{ abProgressNote }}
      </span>
    </div>
    <template v-if="abRecord">
      <div class="flex items-center gap-2">
        <UButton
          v-if="abRecord.blind && !abRevealed"
          label="Reveal models"
          size="xs"
          variant="soft"
          @click="abRevealed = true"
        />
        <UButton
          label="Export run"
          size="xs"
          variant="soft"
          icon="i-tabler-download"
          @click="exportAb()"
        />
        <span
          v-if="abExportNote"
          class="text-xs text-muted"
        >
          {{ abExportNote }}
        </span>
      </div>
      <UTable
        v-model:expanded="expanded"
        :data="abRows"
        :columns="AB_COLUMNS"
        :ui="{
          root: 'fx-card rounded-lg ring ring-default',
          th: 'px-2 py-2 text-xs',
          td: 'px-2 py-2.5 text-xs whitespace-normal break-words'
        }"
      >
        <template #expand-cell="{ row }">
          <UButton
            size="xs"
            variant="ghost"
            color="neutral"
            :icon="row.getIsExpanded() ? 'i-tabler-chevron-down' : 'i-tabler-chevron-right'"
            :aria-label="row.getIsExpanded() ? 'Hide output' : 'Show output'"
            @click="row.toggleExpanded()"
          />
        </template>
        <template #verdict-cell="{ row }">
          <UBadge
            :label="row.original.verdict"
            :color="verdictColor(row.original.verdict)"
            variant="subtle"
            size="sm"
          />
        </template>
        <template #expanded="{ row }">
          <p class="mb-2 text-xs text-muted">Context used: {{ row.original.peak }} tokens</p>
          <pre class="whitespace-pre-wrap break-words font-mono text-xs">{{
            row.original.output
          }}</pre>
          <p
            v-if="row.original.truncated"
            class="text-xs text-muted"
          >
            Output was cut short.
          </p>
        </template>
      </UTable>
    </template>
    <UModal
      v-model:open="overwriteOpen"
      title="Replace the exported run?"
    >
      <template #body>
        <p class="text-sm">This run was already exported to the workspace.</p>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton
            label="Cancel"
            variant="ghost"
            color="neutral"
            @click="overwriteOpen = false"
          />
          <UButton
            label="Replace"
            @click="exportAb(true)"
          />
        </div>
      </template>
    </UModal>
    <UFormField
      v-if="abPast.length > 0"
      label="Past runs"
      description="Stored on this machine; Export copies one into the workspace."
    >
      <div class="flex flex-wrap gap-2">
        <UButton
          v-for="run in abPast"
          :key="run.id"
          :label="`${new Date(run.createdAt).toLocaleString()} · ${run.cells}×${run.tasks}`"
          size="xs"
          variant="soft"
          @click="loadPastRun(run.id)"
        />
      </div>
    </UFormField>
  </div>
</template>

<script lang="ts">
import { ref } from 'vue'
import type { AbRunRecord, AbRunSummary, AbTaskSpec } from '@shared/ollamaHwfit'

// Kept outside the component so a run outlives leaving the page.
const abModels = ref<string[]>([])
const abCtx = ref(16384)
const abBlind = ref(false)
const abRunning = ref(false)
const abRunId = ref('')
const abProgressNote = ref('')
const abRecord = ref<AbRunRecord | null>(null)
const abRevealed = ref(false)
const abPast = ref<AbRunSummary[]>([])
const abExportNote = ref('')
const expanded = ref<Record<string, boolean>>({})
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import type { TableColumn } from '@nuxt/ui'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import { notifyError } from '@renderer/utils/notifyError'
import { formatCtx } from '@renderer/utils/ollamaCatalogText'
import { AB_MAX_CELLS } from '@shared/ollamaHwfit'

let stopProgress: (() => void) | null = null
onBeforeUnmount(() => stopProgress?.())

const AB_TASK_PRESETS: Array<{ id: string; label: string; tasks: AbTaskSpec[] }> = [
  {
    id: 'coding-battery',
    label: 'Coding battery (6 tasks)',
    tasks: [
      {
        id: 'debounce-fix',
        prompt:
          'This TypeScript debounce is buggy: every call schedules a new timer without cancelling the previous one, so fn fires once per call instead of once after the calls stop. Fix it, keeping the name debounce and the signature (fn, ms). Reply with the code only.\nfunction debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number) {\n  let t: ReturnType<typeof setTimeout> | undefined\n  return (...args: A) => {\n    t = setTimeout(() => fn(...args), ms)\n  }\n}',
        expectText: 'clearTimeout'
      },
      {
        id: 'lru-cache',
        prompt:
          'Implement an LRU cache in TypeScript named createLruCache(capacity) returning { get(key), put(key, value) } with O(1) get and put. Getting a key counts as using it. Reply with the code only.',
        expectText: 'createLruCache'
      },
      {
        id: 'retry-jitter',
        prompt:
          'Write an async TypeScript function named fetchWithRetry(url, maxAttempts = 5) that retries a failed fetch with exponential backoff and full jitter (random delay up to the backoff cap), using setTimeout for delays and rethrowing the last error. Reply with the code only.',
        expectText: 'fetchWithRetry'
      },
      {
        id: 'sql-window',
        prompt:
          'Write SQL (PostgreSQL) that returns every employee with a flag column named above_avg (true when the employee earns more than their department average salary). Use a window function. Table: employees(id, name, department_id, salary). Reply with the SQL only.',
        expectText: 'over ('
      },
      {
        id: 'stale-closure',
        prompt:
          'Here is a React bug:\nuseEffect(() => {\n  const id = setInterval(() => setCount(count + 1), 1000)\n  return () => clearInterval(id)\n}, [])\nThe counter never goes past 1. Name the root cause in one short sentence.',
        expectText: 'stale'
      },
      {
        id: 'interval-sweep',
        prompt:
          'Write a TypeScript function named maxConcurrent(intervals: Array<[number, number]>): number that returns the maximum number of overlapping intervals, using a sweep-line approach. Intervals that only touch at an endpoint do not overlap. Reply with the code only.',
        expectText: 'maxConcurrent'
      }
    ]
  },
  {
    id: 'locate-whole',
    label: 'Locate main file (original one-liner)',
    tasks: [
      {
        id: 'locate-main',
        prompt:
          'This is a Rust workspace - locate the main file and confirm that the main loop is executable',
        expectText: 'main'
      }
    ]
  },
  {
    id: 'locate-ranged',
    label: 'Locate main file (ranged reads)',
    tasks: [
      {
        id: 'locate-main-ranged',
        prompt:
          'This is a Rust workspace. Using ranged reads only (never whole files), locate the main file and confirm that the main loop is executable. Name the file path.',
        expectText: 'main'
      }
    ]
  }
]
const AB_PRESET_ITEMS = AB_TASK_PRESETS.map((p) => ({ label: p.label, value: p.id }))
const AB_CTX_ITEMS = [8192, 16384, 32768, 65536].map((n) => ({
  label: `${n / 1024}K`,
  value: n
}))
const AB_COLUMNS: TableColumn<AbRow>[] = [
  { id: 'expand' },
  { accessorKey: 'cell', header: 'Model' },
  { accessorKey: 'verdict', header: 'Result' },
  { accessorKey: 'wall', header: 'Time' },
  { accessorKey: 'genTps', header: 'Tokens/s' }
]

function verdictColor(v: string): 'success' | 'warning' | 'error' | 'neutral' {
  if (v === 'pass') return 'success'
  if (v === 'capped') return 'warning'
  if (v === 'fail' || v === 'error') return 'error'
  return 'neutral'
}

interface AbRow {
  cell: string
  wall: string
  genTps: string
  peak: string
  verdict: string
  output: string
  truncated: boolean
}

const { installed, ensureModelsLoaded } = useOllamaModels()
const atModelCap = computed(() => abModels.value.length >= AB_MAX_CELLS)
const modelsNote = computed(() =>
  atModelCap.value
    ? `A run takes up to ${AB_MAX_CELLS} models. Remove one to pick another.`
    : `Each model runs once per task. Pick up to ${AB_MAX_CELLS}.`
)
const abModelItems = computed(() =>
  installed.value.map((m) => ({
    label: m.name,
    value: m.name,
    disabled: atModelCap.value && !abModels.value.includes(m.name)
  }))
)

const abPresetId = ref(AB_TASK_PRESETS[0].id)
const overwriteOpen = ref(false)

const abRows = computed<AbRow[]>(() =>
  (abRecord.value?.results ?? []).map((r) => {
    let output = r.output ?? ''
    if (r.error) output = r.error
    if (!output) output = 'No output.'
    return {
      cell:
        abRecord.value?.blind && !abRevealed.value && r.label
          ? r.label
          : `${r.model}${r.numCtx ? ` · ${formatCtx(r.numCtx)}` : ''}`,
      wall: `${(r.wallMs / 1000).toFixed(1)}s`,
      genTps: r.genTps ? r.genTps.toFixed(1) : '—',
      peak: r.peakContextTokens ? `${r.peakContextTokens.toLocaleString()}` : '—',
      verdict: r.verdict,
      output,
      truncated: r.outputTruncated ?? false
    }
  })
)

async function refreshAbPast(): Promise<void> {
  try {
    abPast.value = await window.api.ollamaAbList()
  } catch {
    // past-run list is auxiliary; the run itself already reported any failure
  }
}

function showRecord(record: AbRunRecord, saved: boolean): void {
  abRecord.value = record
  expanded.value = {}
  abRevealed.value = false
  abProgressNote.value = saved ? 'Saved on this machine.' : 'Finished — could not save locally.'
  void refreshAbPast()
}

let restored = false

async function runAb(): Promise<void> {
  restored = false
  const preset = AB_TASK_PRESETS.find((p) => p.id === abPresetId.value) ?? AB_TASK_PRESETS[0]
  const runId = `ab-${Date.now().toString(36)}`
  abRunId.value = runId
  abRunning.value = true
  abProgressNote.value = 'Running…'
  abExportNote.value = ''
  try {
    const res = await window.api.ollamaAbRun({
      runId,
      cells: abModels.value.map((model) => ({ model, numCtx: abCtx.value })),
      tasks: preset.tasks,
      blind: abBlind.value
    })
    if (!res.ok) {
      notifyError({ title: 'A/B run failed', error: new Error(res.error.message) })
      return
    }
    showRecord(res.result, res.saved)
  } catch (error) {
    notifyError({ title: 'A/B run failed', error })
  } finally {
    abRunning.value = false
  }
}

function abortAb(): void {
  if (abRunId.value) window.api.ollamaAbAbort(abRunId.value)
}

async function loadPastRun(runId: string): Promise<void> {
  try {
    const record = await window.api.ollamaAbRead(runId)
    if (record) {
      abRecord.value = record
      expanded.value = {}
      abRevealed.value = false
      abExportNote.value = ''
    }
  } catch (error) {
    notifyError({ title: "Couldn't load that A/B run", error })
  }
}

async function exportAb(overwrite = false): Promise<void> {
  overwriteOpen.value = false
  const record = abRecord.value
  if (!record) return
  try {
    const res = await window.api.ollamaAbExport(record.id, overwrite)
    if (!res.ok && !overwrite && res.error.message.includes('already exists')) {
      overwriteOpen.value = true
      return
    }
    if (!res.ok) {
      notifyError({ title: "Couldn't export A/B run", error: new Error(res.error.message) })
      return
    }
    abExportNote.value = `Exported to ${res.result.path}`
  } catch (error) {
    notifyError({ title: "Couldn't export A/B run", error })
  }
}

onMounted(() => {
  ensureModelsLoaded()
  void refreshAbPast()
  stopProgress = window.api.onOllamaAbProgress((p) => {
    if (p.runId === abRunId.value && p.done) {
      abProgressNote.value = `Model ${p.cellIndex + 1} finished`
    }
  })
  const stopDone = window.api.onOllamaAbDone?.(({ runId, record, saved, error }) => {
    if (runId !== abRunId.value || !restored) return
    restored = false
    abRunning.value = false
    if (record) return showRecord(record, saved)
    abProgressNote.value = ''
    notifyError({ title: 'A/B run failed', error: new Error(error) })
  })
  const prevStop = stopProgress
  stopProgress = () => {
    prevStop?.()
    stopDone?.()
  }
  void hydrateAb()
})

async function hydrateAb(): Promise<void> {
  if (abRunning.value) return
  try {
    const res = await window.api.ollamaAbActive?.()
    if (abRunning.value) return
    if (res?.ok && res.result) {
      restored = true
      abRunId.value = res.result.runId
      abRunning.value = true
      abProgressNote.value = res.result.progress?.done
        ? `Model ${res.result.progress.cellIndex + 1} finished`
        : 'Running…'
    }
  } catch {
    // adoption is best-effort; the run itself still reports in main
  }
}
</script>
