<template>
  <div class="space-y-3">
    <div>
      <p class="type-section-label">Compare models</p>
      <p class="text-xs text-muted">
        Runs three short prompts three times on each model you pick, one model at a time, to find
        the best one for each job. It downloads only models you agree to.
      </p>
    </div>
    <UFormField
      label="Models to compare"
      :description="`Up to ${EVAL_MAX_MODELS}: installed and reviewed, or from Kleron's list.`"
    >
      <USelectMenu
        v-model="picked"
        :items="items"
        value-key="value"
        multiple
        placeholder="Pick models"
        class="w-64"
        :disabled="running"
      />
    </UFormField>
    <div
      v-if="autoEvict && removable.length > 0"
      role="group"
      aria-labelledby="eval-evict-label"
      class="space-y-1"
    >
      <p
        id="eval-evict-label"
        class="text-xs"
      >
        Delete these if they lose. The winner is the {{ BEST_BY[bestBy].winner }}, as set below.
      </p>
      <UCheckbox
        v-for="m in removable"
        :key="m.id"
        :model-value="agreed.includes(m.id)"
        :label="`${m.id} (${formatGiB(m.sizeBytes ?? 0)})`"
        :disabled="running"
        @update:model-value="(on) => agree(m.id, on === true)"
      />
    </div>
    <div
      v-if="pulls.length > 0 && !running"
      class="space-y-2 text-sm"
    >
      <UAlert
        v-if="planProblem"
        color="error"
        variant="subtle"
        title="This can't be compared yet"
        :description="planProblem"
      />
      <p
        v-else-if="!plan"
        class="text-xs text-muted"
      >
        Checking your disk and the models…
      </p>
      <template v-else>
        <p class="font-medium">What will happen</p>
        <ol class="list-decimal space-y-1 pl-5 text-xs">
          <li
            v-for="(step, i) in plan.steps"
            :key="i"
          >
            {{ stepText(step) }}
          </li>
        </ol>
        <p class="text-xs text-muted">{{ diskText(plan) }}</p>
        <UCheckbox
          v-model="pullsAgreed"
          :label="`Download ${pulls.length === 1 ? '1 model' : `${pulls.length} models`} (${formatGiB(plan.downloadBytes)}) and measure before I review`"
          description="A download that doesn't match Kleron's list stays quarantined. It answers these prompts without tools, and nothing else, until you review it."
        />
      </template>
    </div>
    <div class="flex items-center gap-2">
      <UButton
        v-if="!running"
        label="Start"
        icon="i-tabler-player-play"
        size="sm"
        :disabled="picked.length === 0 || (pulls.length > 0 && !(plan && pullsAgreed))"
        @click="start"
      />
      <UButton
        v-else
        label="Stop"
        icon="i-tabler-player-stop"
        size="sm"
        color="error"
        @click="abortEvaluation"
      />
      <span
        v-if="running"
        role="status"
        class="text-xs text-muted"
      >
        {{ progressText }}
      </span>
      <UProgress
        v-if="running && evalProgress?.phase === 'pulling'"
        :model-value="Math.round((evalProgress.fraction ?? 0) * 100)"
        size="sm"
        class="w-40"
        :get-value-label="(done) => `Download of ${evalProgress?.model}: ${done}%`"
      />
    </div>
    <div
      :id="settingRowId('ollama.evalBestBy')"
      class="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 pt-2"
    >
      <div>
        <p class="type-section-label">Best model for each job</p>
        <p class="text-xs text-muted">{{ BEST_BY[bestBy].rule }}</p>
      </div>
      <SettingControl
        setting-key="ollama.evalBestBy"
        :items="BEST_BY_ITEMS"
        size="xs"
        :disabled="running"
      />
    </div>
    <p
      v-if="!evalResult && !running"
      class="text-xs text-muted"
    >
      Compare some models to see the best ones here.
    </p>
    <div
      v-if="evalResult"
      class="space-y-2 text-sm"
    >
      <p v-if="evalResult.aborted">Stopped early, so there are no winners.</p>
      <UTable
        v-else
        :data="results"
        :columns="RESULT_COLUMNS"
        :ui="{
          root: 'fx-card rounded-lg ring ring-default',
          th: 'px-3 py-2 text-xs',
          td: 'px-3 py-2.5 text-xs whitespace-normal break-words'
        }"
      >
        <template #model-cell="{ row: { original } }">
          <span
            v-if="original.best"
            class="font-mono text-highlighted"
            >{{ original.best.model }}</span
          >
          <span
            v-else
            class="text-muted"
          >
            No winner
          </span>
          <p
            v-if="original.next"
            class="mt-0.5 text-muted"
          >
            then <span class="font-mono">{{ original.next.model }}</span>
          </p>
        </template>
        <template #speed-cell="{ row: { original } }">
          <span
            v-if="original.best"
            class="whitespace-nowrap tabular-nums"
            >{{ original.best.medianTps?.toFixed(1) }} tok/s</span
          >
        </template>
        <template #size-cell="{ row: { original } }">
          <span
            v-if="original.best"
            class="whitespace-nowrap tabular-nums"
            >{{ formatGiB(original.best.sizeBytes) }}</span
          >
        </template>
      </UTable>
      <p v-if="heldWinners.length > 0">
        Still quarantined: {{ heldWinners.join(', ') }}. Review before you use it.
      </p>
      <p
        v-for="s in evalResult.skipped"
        :key="s.model"
        class="text-xs text-muted"
      >
        {{ s.model }}: {{ s.reason }}
      </p>
      <p v-if="evalResult.evicted.length > 0">Deleted: {{ evalResult.evicted.join(', ') }}</p>
      <UButton
        v-if="proposals.length > 0"
        :label="`Review ${proposals.length} you could delete…`"
        icon="i-tabler-trash"
        size="xs"
        variant="soft"
        color="neutral"
        @click="removeOpen = true"
      />
    </div>
    <OllamaRemoveDialog
      v-model:open="removeOpen"
      :models="proposals"
      @removed="(models) => (removed = [...removed, ...models])"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { SelectMenuItem, TableColumn } from '@nuxt/ui'
import { formatGiB } from '@shared/catalog/budget'
import {
  BALANCED_SPEED_SHARE,
  EVAL_BEST_BY,
  EVAL_MAX_MODELS,
  proposeEvictions,
  rankModels,
  type EvalBestBy
} from '@shared/catalog/evalPlan'
import type { EvalChoices, EvalPlan, EvalScore, EvalStep } from '@shared/catalog/types'
import type { HwfitTaskClass } from '@shared/ollamaHwfit'
import { useOllamaCatalog } from '@renderer/composables/useOllamaCatalog'
import { settingModel } from '@renderer/composables/useSettingsFields'
import { settingRowId } from '@renderer/composables/useSettingsItems'
import OllamaRemoveDialog from './OllamaRemoveDialog.vue'
import SettingControl from './SettingControl.vue'

const {
  catalog,
  evalRunId,
  evalProgress,
  evalResult,
  planEvaluation,
  startEvaluation,
  abortEvaluation,
  hydrateEvaluation
} = useOllamaCatalog()

onMounted(() => {
  void hydrateEvaluation()
})

const CLASSES: Array<{ id: HwfitTaskClass; label: string }> = [
  { id: 'chat', label: 'Chat' },
  { id: 'codingAgent', label: 'Coding' },
  { id: 'delegate', label: 'Delegate jobs' }
]

const BEST_BY: Record<EvalBestBy, { label: string; winner: string; rule: string }> = {
  speed: {
    label: 'Fastest',
    winner: 'fastest correct model',
    rule: 'The fastest model that answered every prompt correctly.'
  },
  balanced: {
    label: 'Balanced',
    winner: 'smallest of the fast correct models',
    rule: `The smallest correct model that is at least ${BALANCED_SPEED_SHARE * 100}% as fast as the fastest.`
  },
  size: {
    label: 'Smallest',
    winner: 'smallest correct model',
    rule: 'The smallest model that answered every prompt correctly.'
  }
}
const BEST_BY_ITEMS = EVAL_BEST_BY.map((value) => ({ value, label: BEST_BY[value].label }))

interface JobResult {
  id: HwfitTaskClass
  label: string
  best?: EvalScore
  next?: EvalScore
}
const RESULT_COLUMNS: TableColumn<JobResult>[] = [
  { accessorKey: 'label', header: 'Job' },
  { id: 'model', header: 'Model' },
  { id: 'speed', header: 'Speed' },
  { id: 'size', header: 'Size' }
]

const picked = ref<string[]>([])
const agreed = ref<string[]>([])
const removed = ref<string[]>([])
const removeOpen = ref(false)
const autoEvict = settingModel('ollama.evalAutoEvict')
const bestBy = settingModel('ollama.evalBestBy')
const running = computed(() => evalRunId.value !== '')

const usable = computed(() =>
  (catalog.value?.rows ?? []).filter(
    (r) => r.installed === true && ['external', 'load-only', 'tools'].includes(r.trust)
  )
)
const downloadable = computed(() =>
  (catalog.value?.rows ?? []).filter((r) => r.installed === false && r.inCatalog)
)
const items = computed<SelectMenuItem[][]>(() => {
  const full = picked.value.length >= EVAL_MAX_MODELS
  const item = (id: string, label: string): SelectMenuItem => ({
    label,
    value: id,
    disabled: full && !picked.value.includes(id)
  })
  const installed = usable.value.map((r) => item(r.id, r.id))
  const others = downloadable.value.map((r) =>
    item(r.id, `${r.id} (${r.sizeBytes ? formatGiB(r.sizeBytes) : 'size unknown'})`)
  )
  return [
    installed,
    ...(others.length > 0 ? [[{ type: 'label' as const, label: 'Download first' }, ...others]] : [])
  ]
})
const pulls = computed(() => downloadable.value.filter((r) => picked.value.includes(r.id)))
const removable = computed(() => [
  ...usable.value.filter((r) => r.managed && picked.value.includes(r.id)),
  ...pulls.value
])
const choices = computed<EvalChoices>(() => ({
  candidates: picked.value,
  agreedEvictions: autoEvict.value
    ? removable.value.map((r) => r.id).filter((id) => agreed.value.includes(id))
    : [],
  agreedPulls: pulls.value.map((r) => r.id)
}))

// A deleted loser would otherwise turn into a new download to agree to, right above the results.
watch(evalResult, (result) => {
  const gone = result?.evicted ?? []
  if (gone.length > 0) picked.value = picked.value.filter((m) => !gone.includes(m))
})

const plan = ref<EvalPlan | null>(null)
const planProblem = ref('')
const pullsAgreed = ref(false)
let planRequest = 0

watch(
  () => JSON.stringify(choices.value),
  async () => {
    const mine = ++planRequest
    plan.value = null
    planProblem.value = ''
    pullsAgreed.value = false
    if (pulls.value.length === 0) return
    try {
      const found = await planEvaluation(choices.value)
      if (mine !== planRequest) return
      if (found.blocked) planProblem.value = `${found.blocked.reason}${roomHint(found)}`
      else plan.value = found
    } catch (error) {
      if (mine !== planRequest) return
      planProblem.value = error instanceof Error ? error.message : String(error)
    }
  }
)

function roomHint({ blocked }: EvalPlan): string {
  if (!blocked?.shortfallBytes) return ''
  return autoEvict.value
    ? ' Pick fewer models, or let more of them go if they lose.'
    : ' Pick fewer models, or turn on Remove Losing Models to make room between downloads.'
}

function stepText(step: EvalStep): string {
  if (step.kind === 'pull') return `Download ${step.model} (${formatGiB(step.sizeBytes)})`
  if (step.kind === 'evaluate') return `Measure ${step.model}`
  return `Delete a loser among ${step.from.join(', ')} to free ${formatGiB(step.freeBytes)}. If none has lost, the next download is skipped.`
}

function diskText({ peakBytes, budgetBytes }: EvalPlan): string {
  const most = `At most ${formatGiB(peakBytes)} of Kleron's models at once`
  return budgetBytes ? `${most}, within your ${formatGiB(budgetBytes)} budget.` : `${most}.`
}

const deleted = computed(() => [...(evalResult.value?.evicted ?? []), ...removed.value])
/** Deleted models still count when ranking, or a balanced winner could change once a loser is gone. */
const results = computed<JobResult[]>(() =>
  CLASSES.map((c) => {
    const ranked = rankModels(evalResult.value?.scores ?? [], c.id, bestBy.value)
    const [best, next] = ranked.filter((s) => !deleted.value.includes(s.model))
    return { ...c, best, next }
  })
)
const winners = computed(() => results.value.flatMap((r) => (r.best ? [r.best.model] : [])))
const proposals = computed(() => {
  const { scores, aborted } = evalResult.value ?? { scores: [], aborted: true }
  if (aborted) return []
  const managed = new Set((catalog.value?.rows ?? []).filter((r) => r.managed).map((r) => r.id))
  return proposeEvictions(scores, winners.value, (m) => managed.has(m)).filter(
    (p) => !deleted.value.includes(p.model)
  )
})
const progressText = computed(() => {
  const p = evalProgress.value
  if (!p) return 'Starting…'
  if (!p.model) return 'Finishing…'
  const verb = { pulling: 'Downloading', evicted: 'Deleted', kept: 'Kept' }[p.phase as string]
  return `${verb ?? 'Measuring'} ${p.model} (${p.done} of ${p.total} done)`
})
const heldWinners = computed(() => {
  const held = (catalog.value?.rows ?? []).filter((r) => r.trust === 'quarantined')
  return held.map((r) => r.id).filter((id) => winners.value.includes(id))
})

function agree(model: string, on: boolean): void {
  agreed.value = on ? [...agreed.value, model] : agreed.value.filter((m) => m !== model)
}

function start(): void {
  removed.value = []
  void startEvaluation(choices.value)
}
</script>
