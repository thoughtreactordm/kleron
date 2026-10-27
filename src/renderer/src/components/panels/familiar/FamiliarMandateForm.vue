<template>
  <!-- The form wraps the whole modal so every step shares one state and one set
       of errors: inject follows the component tree through UModal's teleport,
       and the Save button reaches the form through its `form` attribute. -->
  <UForm
    id="familiar-mandate"
    v-slot="{ errors }"
    :state="state"
    :validate="validate"
    @submit="submit"
    @error="onError"
  >
    <StepperModal
      v-model:open="open"
      :steps="STEPS"
      :step="stepIndex"
      :step-state="(index) => stepState(index, errors)"
      close-label="Close mandate editor"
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
              {{ editing ? 'Edit mandate' : 'New mandate' }}
            </span>
          </div>
        </div>
      </template>

      <template #sidebar-footer>
        <p class="type-supporting text-muted">
          {{
            editing && editing.status !== 'draft'
              ? 'Changing the project, allowance or tiers sends this mandate back for approval. Its runs wait until you approve it again.'
              : `Saved as a draft. ${familiar.name} runs it only after you approve it.`
          }}
        </p>
      </template>

      <div
        v-if="current.key === 'basics'"
        class="flex flex-col gap-5"
      >
        <UFormField
          label="Name"
          name="name"
          required
        >
          <UInput
            v-model="state.name"
            placeholder="Keep the board moving"
            autofocus
            class="w-full"
          />
        </UFormField>

        <UFormField
          label="Project root"
          name="projectRoot"
          description="The project's main checkout: the folder that owns its board."
          required
        >
          <UInput
            v-model="state.projectRoot"
            placeholder="/path/to/project"
            class="w-full font-mono"
          />
        </UFormField>
      </div>

      <div
        v-else-if="current.key === 'brief'"
        class="flex flex-col gap-5"
      >
        <UFormField
          label="Goals"
          name="goals"
          description="Which cards it works: a card filter (label, workstream, column) or card ids."
        >
          <UTextarea
            v-model="state.goals"
            placeholder="Cards labelled `familiar` in To Do, smallest first"
            :rows="3"
            autoresize
            class="w-full"
          />
        </UFormField>

        <UFormField
          label="Exclusions"
          name="exclusions"
          description="Paths or areas it must leave alone."
        >
          <UTextarea
            v-model="state.exclusions"
            placeholder="src/main/familiar/policy/, anything under .github/"
            :rows="2"
            autoresize
            class="w-full"
          />
        </UFormField>

        <UFormField
          label="Acceptance criteria"
          name="acceptance"
          description="What done looks like for its work."
        >
          <UTextarea
            v-model="state.acceptance"
            placeholder="Lint and typecheck pass; one commit per card"
            :rows="2"
            autoresize
            class="w-full"
          />
        </UFormField>
      </div>

      <div
        v-else-if="current.key === 'limits'"
        class="flex flex-col gap-5"
      >
        <div class="grid grid-cols-3 gap-3">
          <UFormField
            label="Runs per day"
            name="runsPerDay"
            hint="0 = no limit"
          >
            <UInput
              v-model.number="state.runsPerDay"
              type="number"
              :min="0"
              :step="1"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Minutes per run"
            name="runTimeoutMinutes"
            :hint="`0 = ${settingTimeout}`"
          >
            <UInput
              v-model.number="state.runTimeoutMinutes"
              type="number"
              :min="0"
              :step="1"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Paid $ per day"
            name="dailyCapUsd"
            :hint="`0 = $${settingCap.toFixed(2)}`"
          >
            <UInput
              v-model.number="state.dailyCapUsd"
              type="number"
              :min="0"
              :step="0.5"
              class="w-full"
            />
          </UFormField>
        </div>

        <UFormField
          label="Routing profile"
          name="routingProfile"
          description="The tier ladder its delegate steps route through."
        >
          <USelect
            v-model="state.routingProfile"
            :items="profileItems(editing?.routingProfile ?? null)"
            class="w-full"
          />
        </UFormField>
      </div>

      <UFormField
        v-else
        name="tierOverrides"
        description="Loosen or tighten the global policy for this mandate. Money and config always stay Never."
      >
        <div class="mt-1 grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2">
          <template
            v-for="cls in OVERRIDABLE"
            :key="cls"
          >
            <UTooltip :text="ACTION_CLASS_META[cls].examples">
              <span class="truncate text-sm text-default">{{ ACTION_CLASS_META[cls].label }}</span>
            </UTooltip>
            <USelect
              v-model="state.overrides[cls]"
              :items="tierItems(cls)"
              size="sm"
              class="w-44"
            />
          </template>
        </div>
      </UFormField>

      <template #footer>
        <UButton
          color="neutral"
          variant="ghost"
          label="Cancel"
          @click="open = false"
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
            form="familiar-mandate"
            icon="i-lucide-check"
            :label="editing ? 'Save' : 'Save draft'"
            :loading="saving"
          />
        </div>
      </template>
    </StepperModal>
  </UForm>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import type { FormError, FormErrorEvent } from '@nuxt/ui'
import type { ActionClass, Mandate, MandateInput, PolicyTier } from '@shared/familiar/types'
import { errorMessage } from '@shared/errorStrategy'
import { DEFAULT_TIERS, isOverridable } from '@shared/familiar/tiers'
import { composeMandateBody, parseMandateBody } from '@shared/familiar/mandateBody'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useSettingsStore } from '@renderer/stores/settings'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { notifyError } from '@renderer/utils/notifyError'
import StepperModal, {
  type StepperModalStep,
  type StepperModalStepState
} from '@renderer/components/shared/StepperModal.vue'
import { ACTION_CLASS_META, TIER_META, TIERS } from './familiarFormat'
import { DEFAULT_PROFILE, useRoutingProfiles } from './useRoutingProfiles'

/** USelect stand-in for "use the global tier". */
const INHERIT = 'default'
type OverrideChoice = PolicyTier | typeof INHERIT

const OVERRIDABLE = (Object.keys(DEFAULT_TIERS) as ActionClass[]).filter(isOverridable)

interface MandateStep extends StepperModalStep {
  /** Form fields this step owns, so errors map back to it. */
  fields: string[]
}

const STEPS: MandateStep[] = [
  {
    key: 'basics',
    label: 'Basics',
    title: 'Name and project',
    description: 'Where it works',
    icon: 'i-lucide-folder-git-2',
    fields: ['name', 'projectRoot']
  },
  {
    key: 'brief',
    label: 'Brief',
    title: 'The brief',
    description: 'What it works on',
    icon: 'i-lucide-target',
    fields: ['goals', 'exclusions', 'acceptance']
  },
  {
    key: 'limits',
    label: 'Limits',
    title: 'Allowance and routing',
    description: 'How much it may spend',
    icon: 'i-lucide-gauge',
    fields: ['runsPerDay', 'runTimeoutMinutes', 'dailyCapUsd', 'routingProfile']
  },
  {
    key: 'tiers',
    label: 'Permissions',
    title: 'Tier overrides',
    description: 'What it may do unasked',
    icon: 'i-lucide-shield-check',
    fields: ['tierOverrides']
  }
]

const familiar = useFamiliarStore()
const settings = useSettingsStore()
const workspace = useWorkspaceStore()
const { profileItems } = useRoutingProfiles()

const settingTimeout = computed(() => `${settings.get('familiar.runTimeoutMinutes')} min`)
const settingCap = computed(() => settings.get('familiar.defaultDailyCapUsd') as number)

const editing = computed<Mandate | null>(() =>
  familiar.mandateEditor && familiar.mandateEditor !== 'new' ? familiar.mandateEditor : null
)

const open = computed({
  get: () => familiar.mandateEditor !== null,
  set: (value: boolean) => {
    if (!value) familiar.mandateEditor = null
  }
})

const state = reactive({
  name: '',
  projectRoot: '',
  goals: '',
  exclusions: '',
  acceptance: '',
  runsPerDay: 0,
  runTimeoutMinutes: 0,
  dailyCapUsd: 0,
  routingProfile: DEFAULT_PROFILE,
  overrides: {} as Record<ActionClass, OverrideChoice>
})

const saving = ref(false)

// Every step is open from the start: only Basics has required fields, and a
// failed save jumps back to whichever step holds the error.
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

/** A failed save jumps to the first step holding an error, where its field shows it. */
function onError(event: FormErrorEvent): void {
  const index = STEPS.findIndex((_, i) => stepHasErrors(i, event.errors))
  if (index !== -1) stepIndex.value = index
}

function tierItems(cls: ActionClass): { label: string; value: OverrideChoice }[] {
  return [
    { label: `Default (${TIER_META[DEFAULT_TIERS[cls]].label})`, value: INHERIT },
    ...TIERS.map((tier) => ({ label: TIER_META[tier].label, value: tier }))
  ]
}

// Fill the form each time it opens: from the mandate, or blank for a draft on the open project.
watch(
  () => familiar.mandateEditor,
  (editor) => {
    if (!editor) return
    const m = editor === 'new' ? null : editor
    stepIndex.value = 0
    const brief = parseMandateBody(m?.body ?? '')
    Object.assign(state, {
      name: m?.name ?? '',
      projectRoot:
        m?.projectRoot ?? workspace.folders.find((f) => f.id === workspace.pmRootId)?.path ?? '',
      ...brief,
      runsPerDay: m?.allowance.runsPerDay ?? 0,
      runTimeoutMinutes: m?.allowance.runTimeoutMinutes ?? 0,
      dailyCapUsd: m?.allowance.dailyCapUsd ?? 0,
      routingProfile: m?.routingProfile || DEFAULT_PROFILE,
      overrides: Object.fromEntries(
        OVERRIDABLE.map((cls) => [cls, m?.tierOverrides[cls] ?? INHERIT])
      ) as Record<ActionClass, OverrideChoice>
    })
  },
  { immediate: true }
)

const ABSOLUTE = /^(\/|[a-zA-Z]:[\\/]|\\\\)/

function validate(s: Partial<typeof state>): FormError[] {
  const errors: FormError[] = []
  if (!s.name?.trim()) errors.push({ name: 'name', message: 'Give the mandate a name' })
  if (!s.projectRoot?.trim()) {
    errors.push({ name: 'projectRoot', message: "Enter the project's folder" })
  } else if (!ABSOLUTE.test(s.projectRoot.trim())) {
    errors.push({ name: 'projectRoot', message: 'Use an absolute path' })
  }
  for (const key of ['runsPerDay', 'runTimeoutMinutes', 'dailyCapUsd'] as const) {
    const n = s[key]
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) {
      errors.push({ name: key, message: 'Enter 0 or more' })
    }
  }
  return errors
}

async function submit(): Promise<void> {
  const prior = editing.value
  const input: MandateInput = {
    ...(prior && { id: prior.id }),
    name: state.name.trim(),
    projectRoot: state.projectRoot.trim(),
    body: composeMandateBody(state),
    allowance: {
      runsPerDay: state.runsPerDay,
      runTimeoutMinutes: state.runTimeoutMinutes,
      dailyCapUsd: state.dailyCapUsd
    },
    routingProfile: state.routingProfile === DEFAULT_PROFILE ? null : state.routingProfile,
    tierOverrides: Object.fromEntries(
      Object.entries(state.overrides).filter(([, tier]) => tier !== INHERIT)
    )
  }
  saving.value = true
  try {
    const saved = await familiar.saveMandate(input)
    familiar.mandateEditor = null
    const reapprove = prior && prior.status !== 'draft' && saved.status === 'draft'
    useToast().add({
      title: prior ? 'Mandate saved' : 'Mandate drafted',
      description:
        saved.status !== 'draft'
          ? saved.name
          : reapprove
            ? `${saved.name} needs your approval again before it runs.`
            : `Approve ${saved.name} on the Mandates tab to let ${familiar.name} run it.`,
      color: saved.status === 'draft' ? 'warning' : 'success',
      icon: 'i-lucide-scroll-text'
    })
  } catch (error) {
    notifyError({
      title: "Couldn't save the mandate",
      error,
      description: `${errorMessage(error)} Fix it and save again; the form keeps your changes.`
    })
  } finally {
    saving.value = false
  }
}
</script>
