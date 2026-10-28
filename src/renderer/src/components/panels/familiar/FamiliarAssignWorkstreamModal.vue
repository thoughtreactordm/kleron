<template>
  <UModal
    :title="`Assign a workstream to ${familiar.name}`"
    description="It works the workstream's open cards one at a time on one phase branch, then asks to open one PR."
    :ui="{ content: 'sm:max-w-2xl' }"
  >
    <template #body>
      <UForm
        id="familiar-assign-workstream"
        :state="state"
        :validate="validate"
        class="space-y-4"
        @submit="submit"
      >
        <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <UFormField
            label="Workstream"
            name="workstream"
            required
          >
            <USelectMenu
              v-model="state.workstream"
              :items="workstreamItems"
              value-key="value"
              placeholder="Pick a workstream"
              :search-input="{ placeholder: 'Find a workstream…' }"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Mandate"
            name="mandateId"
            required
          >
            <USelect
              v-model="state.mandateId"
              :items="mandateItems"
              placeholder="Pick a mandate"
              class="w-full"
            />
          </UFormField>
        </div>

        <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <UFormField
            label="Only cards labelled"
            name="labels"
            description="Any of these. Leave it empty to take every card."
          >
            <USelectMenu
              v-model="state.labels"
              :items="labelOptions"
              multiple
              icon="i-lucide-tag"
              placeholder="Any label"
              :search-input="{ placeholder: 'Filter labels…' }"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Skip cards labelled"
            name="excludeLabels"
            description="Cards with any of these stay out of the chain."
          >
            <USelectMenu
              v-model="state.excludeLabels"
              :items="labelOptions"
              multiple
              icon="i-lucide-tag"
              placeholder="None"
              :search-input="{ placeholder: 'Filter labels…' }"
              class="w-full"
            />
          </UFormField>
        </div>

        <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <UFormField
            label="Run window"
            name="runWindow"
            :description="windowHint"
          >
            <USelect
              v-model="state.runWindow"
              :items="RUN_WINDOW_ITEMS"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Chain cap"
            name="capUsd"
            description="Optional. Paid spend this workstream may draw before it waits for you."
          >
            <UInput
              v-model="state.capUsd"
              type="number"
              :min="0"
              :step="0.5"
              placeholder="No cap"
              class="w-40"
            >
              <template #leading>
                <span class="text-muted text-sm">$</span>
              </template>
            </UInput>
          </UFormField>
        </div>

        <template v-if="mandate">
          <UFormField
            v-if="!mandate.checks.length"
            name="withoutChecks"
          >
            <UAlert
              color="warning"
              variant="subtle"
              icon="i-lucide-triangle-alert"
              title="This mandate has no checks"
              description="Nothing would verify a step before it merges into the phase branch. Add checks to the mandate on the Mandates tab, or run without them."
            />
            <UCheckbox
              v-model="state.withoutChecks"
              label="Run without checks"
              class="mt-2"
            />
          </UFormField>
          <p
            v-else
            class="type-supporting text-muted"
          >
            Each step is checked with
            <span class="font-mono">{{ mandate.checks.join(', ') }}</span>
            before it merges.
          </p>
        </template>

        <div class="space-y-1.5">
          <div class="flex items-center gap-2">
            <p class="type-section-label text-muted flex-1">Order</p>
            <UIcon
              v-if="planLoading"
              name="i-lucide-loader-circle"
              class="size-3.5 animate-spin text-dimmed"
            />
            <span
              v-else-if="plan"
              class="type-supporting text-dimmed tabular-nums"
            >
              {{ plan.order.length }} to work
            </span>
          </div>
          <p
            v-if="!state.workstream || !state.mandateId"
            class="type-supporting text-dimmed"
          >
            Pick a workstream and a mandate to see the cards in the order {{ familiar.name }} takes
            them.
          </p>
          <p
            v-else-if="planError"
            class="type-supporting text-error"
          >
            Couldn't read the order: {{ planError }}
          </p>
          <template v-else-if="plan">
            <ol
              v-if="previewRows.length"
              class="max-h-64 overflow-y-auto divide-y divide-default rounded-lg ring ring-default"
            >
              <li
                v-for="row in previewRows"
                :key="row.card.taskId"
                class="flex items-center gap-2 px-2.5 py-1.5 text-sm"
              >
                <span class="w-5 shrink-0 text-right tabular-nums text-dimmed">
                  {{ row.position ?? '' }}
                </span>
                <UBadge
                  v-if="row.card.ref"
                  :label="row.card.ref"
                  color="neutral"
                  variant="subtle"
                  size="sm"
                  class="shrink-0 font-mono"
                />
                <span
                  class="min-w-0 flex-1 truncate"
                  :class="row.kind === 'next' ? 'text-default' : 'text-muted'"
                >
                  {{ row.card.title }}
                </span>
                <UBadge
                  v-if="row.kind === 'human'"
                  label="Only you"
                  icon="i-lucide-user"
                  color="neutral"
                  variant="outline"
                  size="sm"
                  class="shrink-0"
                />
                <UBadge
                  v-else-if="row.kind === 'blocked'"
                  label="Blocked"
                  icon="i-lucide-octagon-pause"
                  color="neutral"
                  variant="outline"
                  size="sm"
                  class="shrink-0"
                />
              </li>
            </ol>
            <p
              v-else
              class="type-supporting text-dimmed"
            >
              No open cards match.
            </p>
            <p
              v-if="plan.waitReason"
              class="type-supporting text-muted"
            >
              Nothing can start yet: {{ plan.waitReason }}.
            </p>
          </template>
        </div>
      </UForm>
    </template>
    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          label="Cancel"
          @click="emit('close', null)"
        />
        <UButton
          type="submit"
          form="familiar-assign-workstream"
          icon="i-lucide-cat"
          :label="`Assign to ${familiar.name}`"
          :loading="saving"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
/**
 * Assign a workstream to Familiar (spec-familiar-chains CH1, §4.8), opened
 * through `useOverlay` from the board or the palette. The preview is main's
 * `chainSelect` on the board now, so its order is the one the chain runs.
 * Closes with the new ownership; a refusal is reported and the form stays.
 */
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import type { FormError } from '@nuxt/ui'
import { errorMessage } from '@shared/errorStrategy'
import {
  CHAIN_RUN_WINDOWS,
  type ChainPlan,
  type ChainPlanCard,
  type ChainRunWindow,
  type WorkstreamOwnership
} from '@shared/familiar/types'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useKanbanStore } from '@renderer/stores/kanban'
import { notifyError } from '@renderer/utils/notifyError'
import { CHAIN_RUN_WINDOW_LABEL } from './familiarFormat'

const props = defineProps<{
  /** The workstream to preselect; the palette leaves it for you to pick. */
  workstream?: string
}>()

const emit = defineEmits<{
  close: [ownership: WorkstreamOwnership | null]
}>()

const familiar = useFamiliarStore()
const kanban = useKanbanStore()

const RUN_WINDOW_ITEMS = CHAIN_RUN_WINDOWS.map((value) => ({
  label: CHAIN_RUN_WINDOW_LABEL[value],
  value
}))

/** Active project mandates on the board's project. */
const mandates = computed(() => {
  const root = familiar.pmRoot?.replace(/[\\/]+$/, '')
  return familiar.mandates.filter(
    (m) =>
      m.kind === 'project' &&
      m.status === 'active' &&
      m.projectRoot?.replace(/[\\/]+$/, '') === root
  )
})

const state = reactive({
  workstream: props.workstream,
  mandateId: mandates.value[0]?.id,
  labels: [] as string[],
  excludeLabels: [] as string[],
  runWindow: 'any' as ChainRunWindow,
  capUsd: '',
  withoutChecks: false
})

const mandate = computed(() => mandates.value.find((m) => m.id === state.mandateId))

const mandateItems = computed(() => mandates.value.map((m) => ({ label: m.name, value: m.id })))

/** Every workstream; ones Familiar already owns here can't be picked twice. */
const workstreamItems = computed(() =>
  kanban.workstreams.map((w) => {
    const owned = !!familiar.ownershipFor(w.tag)
    return {
      label: `${w.tag} · ${w.name}`,
      value: w.tag,
      disabled: owned,
      ...(owned && { description: `Already owned by ${familiar.name}` })
    }
  })
)

/** Every label on the board, sorted the way the board's label filter sorts them. */
const labelOptions = computed(() => {
  const labels = new Set<string>()
  for (const c of kanban.allCards) for (const l of c.labels) labels.add(l)
  return [...labels].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
})

const windowHint = computed(() => {
  if (state.runWindow === 'any') return 'When a step may start. A running step always finishes.'
  if (mandate.value && !mandate.value.schedule?.workingHours) {
    return 'The mandate has no working hours, so the chain waits until you set them in its schedule.'
  }
  const hours = mandate.value?.schedule?.workingHours
  return hours ? `Working hours are ${hours.start}–${hours.end}, from the mandate's schedule.` : ''
})

/** The cap as a number; empty means no cap. */
const capValue = computed(() => (String(state.capUsd).trim() ? Number(state.capUsd) : undefined))

function validate(s: Partial<typeof state>): FormError[] {
  const errors: FormError[] = []
  if (!s.workstream) errors.push({ name: 'workstream', message: 'Pick a workstream' })
  if (!s.mandateId) errors.push({ name: 'mandateId', message: 'Pick a mandate' })
  const cap = capValue.value
  if (cap !== undefined && !(Number.isFinite(cap) && cap > 0)) {
    errors.push({ name: 'capUsd', message: 'Enter a positive amount, or leave it empty' })
  }
  if (mandate.value && !mandate.value.checks.length && !s.withoutChecks) {
    errors.push({ name: 'withoutChecks', message: 'Confirm running without checks' })
  }
  return errors
}

// ── Preview: main's chainSelect on the board now ────────────────────────────

const plan = ref<ChainPlan | null>(null)
const planError = ref<string | null>(null)
const planLoading = ref(false)
let planSeq = 0
let planTimer: ReturnType<typeof setTimeout> | null = null

type PreviewRow = {
  card: ChainPlanCard
  kind: 'next' | 'blocked' | 'human'
  position?: number
}

/** The order first, then the cards it can't reach yet, then the ones left for you. */
const previewRows = computed<PreviewRow[]>(() => {
  const p = plan.value
  if (!p) return []
  return [
    ...p.order.map((card, i) => ({ card, kind: 'next' as const, position: i + 1 })),
    ...p.blocked.map((card) => ({ card, kind: 'blocked' as const })),
    ...p.humanOnly.map((card) => ({ card, kind: 'human' as const }))
  ]
})

async function loadPlan(): Promise<void> {
  const seq = ++planSeq
  if (!state.workstream || !state.mandateId) {
    plan.value = null
    planLoading.value = false
    return
  }
  planLoading.value = true
  try {
    const next = await familiar.planChain({
      mandateId: state.mandateId,
      workstream: state.workstream,
      filter: { labels: [...state.labels], excludeLabels: [...state.excludeLabels] }
    })
    if (seq !== planSeq) return
    plan.value = next
    planError.value = null
  } catch (error) {
    if (seq !== planSeq) return
    plan.value = null
    planError.value = errorMessage(error)
  } finally {
    if (seq === planSeq) planLoading.value = false
  }
}

watch(
  () => [state.workstream, state.mandateId, [...state.labels], [...state.excludeLabels]],
  () => {
    if (planTimer) clearTimeout(planTimer)
    planTimer = setTimeout(() => void loadPlan(), 150)
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  if (planTimer) clearTimeout(planTimer)
})

// ── Submit ───────────────────────────────────────────────────────────────────

const saving = ref(false)

async function submit(): Promise<void> {
  if (saving.value || !state.workstream || !state.mandateId) return
  saving.value = true
  try {
    const ownership = await familiar.ownWorkstream({
      mandateId: state.mandateId,
      workstream: state.workstream,
      filter: { labels: [...state.labels], excludeLabels: [...state.excludeLabels] },
      runWindow: state.runWindow,
      ...(capValue.value !== undefined && { capUsd: capValue.value }),
      ...(state.withoutChecks && { withoutChecks: true })
    })
    emit('close', ownership)
  } catch (error) {
    notifyError({
      title: `Couldn't assign ${state.workstream} to ${familiar.name}`,
      error,
      description: `${errorMessage(error)} Change the form and try again.`
    })
  } finally {
    saving.value = false
  }
}
</script>
