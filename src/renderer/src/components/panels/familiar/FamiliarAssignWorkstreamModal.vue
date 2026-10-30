<template>
  <!-- The form wraps the whole modal so every step shares one state and one set
       of errors, as the directive form does; the Assign button reaches it through
       its `form` attribute. -->
  <UForm
    id="familiar-assign-workstream"
    v-slot="{ errors }"
    :state="state"
    :validate="validate"
    @submit="submit"
    @error="onError"
  >
    <StepperModal
      :open="open"
      :steps="STEPS"
      :step="stepIndex"
      :step-state="(index) => stepState(index, errors)"
      close-label="Close the workstream assignment"
      @update:open="(value) => !value && emit('close', null)"
      @after:leave="emit('after:leave')"
      @select="goTo"
    >
      <template #brand>
        <div class="flex items-center gap-2.5">
          <UIcon
            name="i-lucide-cat"
            class="size-7 text-primary"
          />
          <div class="flex min-w-0 flex-col gap-1">
            <span
              class="truncate font-mono text-base leading-none font-semibold tracking-tight text-highlighted"
            >
              {{ familiar.name }}
            </span>
            <span class="type-micro leading-none tracking-widest text-muted uppercase">
              Assign workstream
            </span>
          </div>
        </div>
      </template>

      <template #sidebar-footer>
        <p class="type-supporting text-muted">
          {{ familiar.name }} works one card at a time on one phase branch, then asks you before it
          pushes and opens the PR. Release it any time.
        </p>
      </template>

      <div
        v-if="current.key === 'workstream'"
        class="flex flex-col gap-5"
      >
        <UFormField
          label="Workstream"
          name="workstream"
          description="Its open cards are worked in dependency order. Cards added later are picked up too."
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
          label="Project access"
          name="accessId"
          description="Its allowance, policy and checks, and its default directive's schedule, apply to every step."
          required
        >
          <USelect
            v-model="state.accessId"
            :items="accessItems"
            placeholder="Pick a project access"
            class="w-full"
          />
        </UFormField>
      </div>

      <div
        v-else-if="current.key === 'cards'"
        class="flex flex-col gap-5"
      >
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
            v-if="!state.workstream || !state.accessId"
            class="type-supporting text-dimmed"
          >
            Pick a workstream and a project access to see the cards in the order
            {{ familiar.name }} takes them.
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
              class="divide-y divide-default rounded-lg ring ring-default"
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
      </div>

      <div
        v-else-if="current.key === 'limits'"
        class="flex flex-col gap-5"
      >
        <UFormField
          label="Run window"
          name="runWindow"
          :description="windowHint"
        >
          <USelect
            v-model="state.runWindow"
            :items="RUN_WINDOW_ITEMS"
            class="w-64"
          />
        </UFormField>
        <UFormField
          label="Chain cap"
          name="capUsd"
          description="Optional. Paid spend this workstream may draw before it waits for you. The project access's daily cap and quota reserve apply as well."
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

      <div
        v-else-if="current.key === 'checks'"
        class="flex flex-col gap-5"
      >
        <p
          v-if="!access"
          class="text-sm text-muted"
        >
          Pick a project access first: its checks verify each step.
        </p>
        <UFormField
          v-else-if="!access.checks.length"
          name="withoutChecks"
        >
          <UAlert
            color="warning"
            variant="subtle"
            icon="i-lucide-triangle-alert"
            :title="`${access.name} has no checks`"
            description="Nothing would verify a step before it merges into the phase branch. Add checks to the project access on the Directives tab, or run without them."
          />
          <UCheckbox
            v-model="state.withoutChecks"
            label="Run without checks"
            class="mt-3"
          />
        </UFormField>
        <template v-else>
          <p class="text-sm text-default">
            After each step, the host runs these in the worktree. A step merges only if it adds no
            new failures to what the base already had.
          </p>
          <ul class="space-y-1">
            <li
              v-for="check in access.checks"
              :key="check"
              class="flex items-center gap-2 text-sm"
            >
              <UIcon
                name="i-lucide-circle-check"
                class="size-4 shrink-0 text-success"
              />
              <span class="font-mono">{{ check }}</span>
            </li>
          </ul>
        </template>
      </div>

      <template #footer>
        <UButton
          color="neutral"
          variant="ghost"
          label="Cancel"
          @click="emit('close', null)"
        />
        <div class="flex items-center gap-2">
          <UButton
            v-if="stepIndex > 0"
            variant="soft"
            color="neutral"
            icon="i-lucide-arrow-left"
            label="Back"
            @click="goTo(stepIndex - 1)"
          />
          <UButton
            v-if="!isLastStep"
            variant="soft"
            color="neutral"
            trailing-icon="i-lucide-arrow-right"
            label="Next"
            @click="goTo(stepIndex + 1)"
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
    </StepperModal>
  </UForm>
</template>

<script setup lang="ts">
/**
 * Assign a workstream to Familiar (spec-familiar-chains CH1, §4.8), on the
 * directive form's StepperModal shell and opened through `useOverlay` from the
 * board, a card or the palette. The order preview is main's `chainSelect` on
 * the board now, so it's the order the chain runs. Closes with the new
 * ownership; a refusal is reported and the form stays open.
 */
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import type { FormError, FormErrorEvent } from '@nuxt/ui'
import { errorMessage } from '@shared/errorStrategy'
import {
  CHAIN_RUN_WINDOWS,
  type ChainPlan,
  type ChainPlanCard,
  type ChainRunWindow,
  type WorkstreamOwnership
} from '@shared/familiar/types'
import StepperModal, {
  type StepperModalStep,
  type StepperModalStepState
} from '@renderer/components/shared/StepperModal.vue'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useKanbanStore } from '@renderer/stores/kanban'
import { notifyError } from '@renderer/utils/notifyError'
import { CHAIN_RUN_WINDOW_LABEL } from './familiarFormat'

const props = defineProps<{
  /** Set by `useOverlay`. */
  open?: boolean
  /** The workstream to preselect; the palette leaves it for you to pick. */
  workstream?: string
}>()

const emit = defineEmits<{
  close: [ownership: WorkstreamOwnership | null]
  /** Forwarded from the modal, so `useOverlay` unmounts this once it has closed. */
  'after:leave': []
}>()

const familiar = useFamiliarStore()
const kanban = useKanbanStore()

type AssignStep = StepperModalStep & { fields: string[] }

const STEPS: AssignStep[] = [
  {
    key: 'workstream',
    label: 'Workstream',
    title: 'Workstream and project access',
    description: 'What it owns',
    icon: 'i-lucide-layers',
    fields: ['workstream', 'accessId']
  },
  {
    key: 'cards',
    label: 'Cards',
    title: 'Which cards, in what order',
    description: 'Filter and preview',
    icon: 'i-lucide-list-ordered',
    fields: ['labels', 'excludeLabels']
  },
  {
    key: 'limits',
    label: 'Limits',
    title: 'When it runs and what it spends',
    description: 'Run window and cap',
    icon: 'i-lucide-gauge',
    fields: ['runWindow', 'capUsd']
  },
  {
    key: 'checks',
    label: 'Checks',
    title: 'How each step is verified',
    description: "The project access's checks",
    icon: 'i-lucide-shield-check',
    fields: ['withoutChecks']
  }
]

const RUN_WINDOW_ITEMS = CHAIN_RUN_WINDOWS.map((value) => ({
  label: CHAIN_RUN_WINDOW_LABEL[value],
  value
}))

/** Active project accesses on the board's project. */
const accesses = computed(() => {
  const root = familiar.pmRoot?.replace(/[\\/]+$/, '')
  return familiar.accesses.filter(
    (a) =>
      a.kind === 'project' &&
      a.status === 'active' &&
      a.projectRoot?.replace(/[\\/]+$/, '') === root
  )
})

const state = reactive({
  workstream: props.workstream,
  accessId: accesses.value[0]?.id,
  labels: [] as string[],
  excludeLabels: [] as string[],
  runWindow: 'any' as ChainRunWindow,
  capUsd: '',
  withoutChecks: false
})

const access = computed(() => accesses.value.find((a) => a.id === state.accessId))

/** The access's default directive: a chain works under it, so its schedule sets the hours. */
const defaultDirective = computed(() =>
  familiar.directives.find((d) => d.accessId === state.accessId && d.isDefault)
)

const accessItems = computed(() => accesses.value.map((a) => ({ label: a.name, value: a.id })))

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
  const hours = defaultDirective.value?.schedule?.workingHours
  if (access.value && !hours) {
    return 'Its default directive has no working hours, so the chain waits until you set them in its schedule.'
  }
  return hours
    ? `Working hours are ${hours.start}–${hours.end}, from the default directive's schedule.`
    : ''
})

/** The cap as a number; empty means no cap. */
const capValue = computed(() => (String(state.capUsd).trim() ? Number(state.capUsd) : undefined))

function validate(s: Partial<typeof state>): FormError[] {
  const errors: FormError[] = []
  if (!s.workstream) errors.push({ name: 'workstream', message: 'Pick a workstream' })
  if (!s.accessId) errors.push({ name: 'accessId', message: 'Pick a project access' })
  const cap = capValue.value
  if (cap !== undefined && !(Number.isFinite(cap) && cap > 0)) {
    errors.push({ name: 'capUsd', message: 'Enter a positive amount, or leave it empty' })
  }
  if (access.value && !access.value.checks.length && !s.withoutChecks) {
    errors.push({ name: 'withoutChecks', message: 'Confirm running without checks' })
  }
  return errors
}

// ── Steps ────────────────────────────────────────────────────────────────────

const stepIndex = ref(0)
const current = computed(() => STEPS[stepIndex.value])
const isLastStep = computed(() => stepIndex.value === STEPS.length - 1)

function stepHasErrors(index: number, errors: { name?: string }[]): boolean {
  return errors.some((e) => e.name !== undefined && STEPS[index].fields.includes(e.name))
}

function stepState(index: number, errors: { name?: string }[]): StepperModalStepState {
  return { error: stepHasErrors(index, errors) }
}

function goTo(index: number): void {
  if (index >= 0 && index < STEPS.length) stepIndex.value = index
}

/** A refused submit jumps to the first step holding an error, where its field shows it. */
function onError(event: FormErrorEvent): void {
  const index = STEPS.findIndex((_, i) => stepHasErrors(i, event.errors))
  if (index !== -1) stepIndex.value = index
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
  if (!state.workstream || !state.accessId) {
    plan.value = null
    planLoading.value = false
    return
  }
  planLoading.value = true
  try {
    const next = await familiar.planChain({
      accessId: state.accessId,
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
  () => [state.workstream, state.accessId, [...state.labels], [...state.excludeLabels]],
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
  if (saving.value || !state.workstream || !state.accessId) return
  saving.value = true
  try {
    const ownership = await familiar.ownWorkstream({
      accessId: state.accessId,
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
