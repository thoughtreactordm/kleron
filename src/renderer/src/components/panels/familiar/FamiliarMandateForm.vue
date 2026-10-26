<template>
  <UModal
    v-model:open="open"
    :title="editing ? `Edit ${editing.name}` : 'New mandate'"
    :description="`What ${familiar.name} may work on in one project, and within what limits.`"
  >
    <template #body>
      <UForm
        id="familiar-mandate"
        :state="state"
        :validate="validate"
        class="space-y-4"
        @submit="submit"
      >
        <UAlert
          v-if="editing && editing.status !== 'draft'"
          color="info"
          variant="subtle"
          icon="i-lucide-info"
          description="Changing the project, allowance or tiers sends this mandate back for approval. Its runs wait until you approve it again."
        />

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

        <UFormField
          label="Tier overrides"
          name="tierOverrides"
          description="Loosen or tighten the global policy for this mandate. Money and config always stay Never."
        >
          <div class="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1.5">
            <template
              v-for="cls in OVERRIDABLE"
              :key="cls"
            >
              <UTooltip :text="ACTION_CLASS_META[cls].examples">
                <span class="text-sm text-default truncate">{{
                  ACTION_CLASS_META[cls].label
                }}</span>
              </UTooltip>
              <USelect
                v-model="state.overrides[cls]"
                :items="tierItems(cls)"
                size="xs"
                class="w-40"
              />
            </template>
          </div>
        </UFormField>
      </UForm>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          label="Cancel"
          @click="open = false"
        />
        <UButton
          type="submit"
          form="familiar-mandate"
          :label="editing ? 'Save' : 'Save draft'"
          :loading="saving"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import type { FormError } from '@nuxt/ui'
import type { ActionClass, Mandate, MandateInput, PolicyTier } from '@shared/familiar/types'
import { errorMessage } from '@shared/errorStrategy'
import { DEFAULT_TIERS, isOverridable } from '@shared/familiar/tiers'
import { composeMandateBody, parseMandateBody } from '@shared/familiar/mandateBody'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useSettingsStore } from '@renderer/stores/settings'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { notifyError } from '@renderer/utils/notifyError'
import { ACTION_CLASS_META, TIER_META, TIERS } from './familiarFormat'
import { DEFAULT_PROFILE, useRoutingProfiles } from './useRoutingProfiles'

/** USelect stand-in for "use the global tier". */
const INHERIT = 'default'
type OverrideChoice = PolicyTier | typeof INHERIT

const OVERRIDABLE = (Object.keys(DEFAULT_TIERS) as ActionClass[]).filter(isOverridable)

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
