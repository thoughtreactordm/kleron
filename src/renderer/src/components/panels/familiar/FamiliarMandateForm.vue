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
              ? 'Changing the project, schedule, allowance or tiers sends this mandate back for approval. Its runs wait until you approve it again.'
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
        v-else-if="current.key === 'schedule'"
        class="flex flex-col gap-5"
      >
        <UFormField
          label="Time zone"
          name="timezone"
          description="Scheduled jobs run at wall-clock times in this zone, through daylight-saving changes."
        >
          <USelectMenu
            v-model="state.timezone"
            :items="timeZones"
            virtualize
            class="w-full"
          />
        </UFormField>

        <UFormField
          label="Working hours"
          name="workingHours"
          description="Scheduled jobs only start inside these hours. Cards you assign run at any hour."
        >
          <div class="flex flex-wrap items-center gap-3">
            <USwitch v-model="state.useWorkingHours" />
            <template v-if="state.useWorkingHours">
              <UInput
                v-model="state.workStart"
                type="time"
                aria-label="Working hours start"
                class="w-32"
              />
              <span class="text-sm text-muted">to</span>
              <UInput
                v-model="state.workEnd"
                type="time"
                aria-label="Working hours end"
                class="w-32"
              />
            </template>
            <span
              v-else
              class="text-sm text-muted"
              >Any hour</span
            >
          </div>
        </UFormField>

        <UFormField
          label="Quiet periods"
          name="quietPeriods"
          description="No scheduled job starts inside these. A period that ends before it starts runs past midnight."
        >
          <div class="flex flex-col gap-2">
            <div
              v-for="(period, index) in state.quietPeriods"
              :key="index"
              class="flex items-center gap-3"
            >
              <UInput
                v-model="period.start"
                type="time"
                aria-label="Quiet period start"
                class="w-32"
              />
              <span class="text-sm text-muted">to</span>
              <UInput
                v-model="period.end"
                type="time"
                aria-label="Quiet period end"
                class="w-32"
              />
              <UButton
                icon="i-lucide-x"
                color="neutral"
                variant="ghost"
                size="sm"
                aria-label="Remove quiet period"
                @click="state.quietPeriods.splice(index, 1)"
              />
            </div>
            <UButton
              label="Add quiet period"
              icon="i-lucide-plus"
              color="neutral"
              variant="soft"
              size="sm"
              class="self-start"
              @click="state.quietPeriods.push({ start: '12:00', end: '13:00' })"
            />
          </div>
        </UFormField>

        <UFormField name="offerCatchUp">
          <USwitch
            v-model="state.offerCatchUp"
            label="Ask before catching up"
            description="When jobs were missed while the machine slept or Kleron was closed, put one catch-up in the inbox to run or skip. Off: it runs once on its own."
          />
        </UFormField>
      </div>

      <UFormField
        v-else-if="current.key === 'upkeep'"
        name="upkeep"
        :description="`Upkeep checks report and never change anything. Each new finding becomes a triage card labelled familiar-upkeep; assign one to ${familiar.name} when you want it fixed. They keep to the Schedule step's zone, hours and quiet periods.`"
      >
        <p
          v-if="!familiar.upkeepTemplates.length"
          class="mt-1 text-sm text-muted"
        >
          {{ familiar.name }} is off, so there are no upkeep checks to set up.
        </p>
        <div class="mt-1 flex flex-col gap-3">
          <UCard
            v-for="template in familiar.upkeepTemplates"
            :key="template.id"
            variant="outline"
            :ui="{ body: 'p-3 sm:p-3 flex flex-col gap-3' }"
          >
            <USwitch
              v-model="state.upkeep[template.id].enabled"
              :label="template.title"
              :description="template.description"
            />
            <template v-if="state.upkeep[template.id].enabled">
              <UCheckboxGroup
                v-model="state.upkeep[template.id].weekdays"
                :items="WEEKDAY_ITEMS"
                orientation="horizontal"
                :aria-label="`${template.title} days`"
              />
              <div class="flex flex-wrap items-center gap-2">
                <div
                  v-for="(_, index) in state.upkeep[template.id].times"
                  :key="index"
                  class="flex items-center gap-1"
                >
                  <UInput
                    v-model="state.upkeep[template.id].times[index]"
                    type="time"
                    :aria-label="`${template.title} time`"
                    class="w-32"
                  />
                  <UButton
                    v-if="state.upkeep[template.id].times.length > 1"
                    icon="i-lucide-x"
                    color="neutral"
                    variant="ghost"
                    size="sm"
                    aria-label="Remove time"
                    @click="state.upkeep[template.id].times.splice(index, 1)"
                  />
                </div>
                <UButton
                  label="Add time"
                  icon="i-lucide-plus"
                  color="neutral"
                  variant="soft"
                  size="sm"
                  @click="state.upkeep[template.id].times.push('12:00')"
                />
              </div>
              <UFormField
                v-for="option in template.options"
                :key="option.key"
                :label="option.label"
                :description="option.description"
                size="sm"
              >
                <UInputNumber
                  v-model="state.upkeep[template.id].options[option.key]"
                  :min="option.min"
                  :max="option.max"
                  class="w-32"
                />
              </UFormField>
              <UFormField
                v-if="template.kind === 'agent'"
                label="Agent"
                :description="suggestion(template)"
                size="sm"
              >
                <div class="grid grid-cols-[1fr_9rem] gap-2">
                  <USelectMenu
                    v-model="state.upkeep[template.id].agent.agent"
                    :items="
                      agentItems('The mandate\'s agent', state.upkeep[template.id].agent.agent)
                    "
                    value-key="value"
                    :search-input="{ placeholder: 'Search agents…' }"
                    :aria-label="`${template.title} agent`"
                  >
                    <template #leading>
                      <UIcon
                        :name="agentIcon(state.upkeep[template.id].agent.agent)"
                        class="size-4 text-dimmed"
                      />
                    </template>
                  </USelectMenu>
                  <USelectMenu
                    v-model="state.upkeep[template.id].agent.effort"
                    :items="effortItems(state.upkeep[template.id].agent.agent)"
                    value-key="value"
                    :search-input="false"
                    :aria-label="`${template.title} effort`"
                  />
                </div>
              </UFormField>
            </template>
          </UCard>
        </div>
      </UFormField>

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
          label="Agent"
          name="agent"
          :description="`What its runs use, unless a card names its own agent or an upkeep job overrides it. Opus 5.5 suits goal runs; most upkeep needs less. Route through the profile lets the routing profile pick each run's model, falling back to Claude default. Only ${verifiedBrandNames} for now: other agents join once a live ${familiar.name} run has proved them.`"
        >
          <div class="grid grid-cols-[1fr_9rem] gap-2">
            <USelectMenu
              v-model="state.agent.agent"
              :items="agentItems('Claude default (the CLI\'s model)', state.agent.agent)"
              value-key="value"
              :search-input="{ placeholder: 'Search agents…' }"
              aria-label="Agent"
            >
              <template #leading>
                <UIcon
                  :name="agentIcon(state.agent.agent)"
                  class="size-4 text-dimmed"
                />
              </template>
            </USelectMenu>
            <USelectMenu
              v-model="state.agent.effort"
              :items="effortItems(state.agent.agent)"
              value-key="value"
              :search-input="false"
              aria-label="Effort"
            />
          </div>
        </UFormField>

        <UFormField
          label="Claude billing"
          name="claudeBilling"
          :description="`API credits come from the Anthropic API key in Settings → Providers & Keys, up to the paid $ per day (the default cap is $${settingCap.toFixed(2)} a day).`"
        >
          <USelect
            v-model="state.claudeBilling"
            :items="BILLING_ITEMS"
            class="w-full"
          />
        </UFormField>

        <UFormField
          label="Routing profile"
          name="routingProfile"
          description="The tier ladder its delegate calls are held to, and that picks each run's model when the agent routes through the profile."
        >
          <USelect
            v-model="state.routingProfile"
            :items="profileItems(editing?.routingProfile ?? null)"
            class="w-full"
          />
        </UFormField>
      </div>

      <UFormField
        v-else-if="current.key === 'checks'"
        name="checks"
        :description="`When ${familiar.name} works a workstream, it runs these in its worktree after each card, in order, and the card passes only if they add no new failures. Failures already on the base branch don't count. Each runs for up to ${settingCheckTimeout}.`"
      >
        <div class="mt-1 flex flex-col gap-2">
          <div
            v-for="(_, index) in state.checks"
            :key="index"
            class="flex items-center gap-1"
          >
            <UInput
              v-model="state.checks[index]"
              placeholder="npm run lint"
              aria-label="Check command"
              class="flex-1 font-mono"
              @update:model-value="checksTouched = true"
            />
            <UButton
              icon="i-lucide-arrow-up"
              color="neutral"
              variant="ghost"
              size="sm"
              aria-label="Move check up"
              :disabled="index === 0"
              @click="moveCheck(index, -1)"
            />
            <UButton
              icon="i-lucide-arrow-down"
              color="neutral"
              variant="ghost"
              size="sm"
              aria-label="Move check down"
              :disabled="index === state.checks.length - 1"
              @click="moveCheck(index, 1)"
            />
            <UButton
              icon="i-lucide-x"
              color="neutral"
              variant="ghost"
              size="sm"
              aria-label="Remove check"
              @click="removeCheck(index)"
            />
          </div>
          <p
            v-if="!state.checks.length"
            class="text-sm text-muted"
          >
            No checks. Assigning a workstream will ask you to confirm running without them.
          </p>
          <UButton
            label="Add check"
            icon="i-lucide-plus"
            color="neutral"
            variant="soft"
            size="sm"
            class="self-start"
            @click="addCheck"
          />
        </div>
      </UFormField>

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
import type {
  ActionClass,
  ClaudeBilling,
  Mandate,
  MandateInput,
  MandateSchedule,
  PolicyTier,
  ScheduledJob,
  UpkeepTemplateInfo,
  WallTimeWindow,
  Weekday
} from '@shared/familiar/types'
import { errorMessage } from '@shared/errorStrategy'
import {
  BRIEF_WEEKDAYS,
  DEFAULT_CLAUDE_BILLING,
  FAMILIAR_VERIFIED_BRANDS,
  claudeBillingOf,
  runAgentLabel
} from '@shared/familiar/types'
import { agentBrandLabel } from '@shared/agentBrands'
import { DEFAULT_TIERS, isOverridable } from '@shared/familiar/tiers'
import { composeMandateBody, parseMandateBody } from '@shared/familiar/mandateBody'
import { defaultMandateSchedule, parseWallTime, systemTimeZone } from '@shared/familiar/wallClock'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useSettingsStore } from '@renderer/stores/settings'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { notifyError } from '@renderer/utils/notifyError'
import StepperModal, {
  type StepperModalStep,
  type StepperModalStepState
} from '@renderer/components/shared/StepperModal.vue'
import { ACTION_CLASS_META, CLAUDE_BILLING_META, TIER_META, TIERS } from './familiarFormat'
import { DEFAULT_PROFILE, useRoutingProfiles } from './useRoutingProfiles'
import {
  agentFields,
  fromAgentFields,
  useFamiliarAgents,
  type AgentFields
} from './useFamiliarAgents'

/** USelect stand-in for "use the global tier". */
const INHERIT = 'default'
type OverrideChoice = PolicyTier | typeof INHERIT

const OVERRIDABLE = (Object.keys(DEFAULT_TIERS) as ActionClass[]).filter(isOverridable)

/** One line per Claude billing mode (WS31-25), the default first. */
const BILLING_ITEMS = (['overflow', 'subscription', 'api'] as const).map((value) => ({
  value,
  ...CLAUDE_BILLING_META[value]
}))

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
    key: 'schedule',
    label: 'Schedule',
    title: 'When it may run',
    description: 'Hours and catch-ups',
    icon: 'i-lucide-calendar-clock',
    fields: ['timezone', 'workingHours', 'quietPeriods', 'offerCatchUp']
  },
  {
    key: 'upkeep',
    label: 'Upkeep',
    title: 'Upkeep checks',
    description: 'Recurring reports',
    icon: 'i-lucide-list-checks',
    fields: ['upkeep']
  },
  {
    key: 'limits',
    label: 'Limits',
    title: 'Allowance and routing',
    description: 'How much it may spend',
    icon: 'i-lucide-gauge',
    fields: [
      'runsPerDay',
      'runTimeoutMinutes',
      'dailyCapUsd',
      'agent',
      'claudeBilling',
      'routingProfile'
    ]
  },
  {
    key: 'checks',
    label: 'Checks',
    title: 'Step checks',
    description: 'What verifies each card',
    icon: 'i-lucide-circle-check-big',
    fields: ['checks']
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

/** Monday first, as a week reads. Checkbox values are strings, so each day is its number as text. */
const WEEKDAY_ITEMS = [1, 2, 3, 4, 5, 6, 0].map((day) => {
  const name = BRIEF_WEEKDAYS[day]
  return { label: name.charAt(0).toUpperCase() + name.slice(1), value: String(day) }
})

/** One template's job as the Upkeep step edits it. */
interface UpkeepJobState {
  enabled: boolean
  /** `Weekday` numbers as text, for the checkbox group. */
  weekdays: string[]
  times: string[]
  options: Record<string, number>
  /** The job's agent override; "default" is the mandate's. */
  agent: AgentFields
}

const familiar = useFamiliarStore()
const settings = useSettingsStore()
const workspace = useWorkspaceStore()
const { profileItems } = useRoutingProfiles()
const { agentItems, effortItems, agentIcon } = useFamiliarAgents()

const verifiedBrandNames = FAMILIAR_VERIFIED_BRANDS.map(agentBrandLabel).join(', ')

/** A template's suggested agent, as the override's hint. */
function suggestion(template: UpkeepTemplateInfo): string {
  const hint = template.suggestedAgent
  const label = hint && runAgentLabel({ agentId: hint.id, effort: hint.effort })
  return label
    ? `Overrides the mandate's agent for this check. Suggested: ${label}.`
    : "Overrides the mandate's agent for this check."
}

const settingTimeout = computed(() => `${settings.get('familiar.runTimeoutMinutes')} min`)
const settingCap = computed(() => settings.get('familiar.defaultDailyCapUsd') as number)
const settingCheckTimeout = computed(
  () => `${settings.get('familiar.chain.checkTimeoutMinutes')} min`
)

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
  claudeBilling: DEFAULT_CLAUDE_BILLING as ClaudeBilling,
  agent: agentFields(null),
  routingProfile: DEFAULT_PROFILE,
  overrides: {} as Record<ActionClass, OverrideChoice>,
  timezone: systemTimeZone(),
  useWorkingHours: false,
  workStart: '09:00',
  workEnd: '17:00',
  quietPeriods: [] as WallTimeWindow[],
  offerCatchUp: false,
  /** Keyed by template id: each template is at most one job, whose id is the template's. */
  upkeep: {} as Record<string, UpkeepJobState>,
  checks: [] as string[]
})

/** You edited the checks, so a new mandate's project no longer refills them. */
const checksTouched = ref(false)

function addCheck(): void {
  checksTouched.value = true
  state.checks.push('')
}

function removeCheck(index: number): void {
  checksTouched.value = true
  state.checks.splice(index, 1)
}

function moveCheck(index: number, by: -1 | 1): void {
  checksTouched.value = true
  const [command] = state.checks.splice(index, 1)
  state.checks.splice(index + by, 0, command)
}

/** Every IANA zone, plus the current one if the engine leaves it out (`UTC`). */
const timeZones = computed(() => {
  const zones = Intl.supportedValuesOf('timeZone')
  return zones.includes(state.timezone) ? zones : [state.timezone, ...zones]
})

/** The jobs as the form opened. Ones with no template here are carried through untouched. */
let jobs: ScheduledJob[] = []

function jobState(template: UpkeepTemplateInfo, job: ScheduledJob | undefined): UpkeepJobState {
  return {
    enabled: job?.enabled ?? false,
    weekdays: (job?.weekdays ?? template.defaultCadence.weekdays).map(String),
    times: [...(job?.times ?? template.defaultCadence.times)],
    options: Object.fromEntries(
      template.options.map((o) => [o.key, job?.options?.[o.key] ?? o.default])
    ),
    agent: agentFields(job?.agent)
  }
}

/**
 * The jobs to save: each existing one in its place, updated from the Upkeep
 * step, then a job for each template switched on for the first time. A job
 * switched off stays, disabled, so its schedule keeps its place.
 */
function formJobs(): ScheduledJob[] {
  const known = new Map(familiar.upkeepTemplates.map((t) => [t.id, t]))
  const fromState = (templateId: string, id: string): ScheduledJob => {
    const s = state.upkeep[templateId]
    const weekdays = [...new Set(s.weekdays.map(Number) as Weekday[])].sort()
    // Collect templates run without an agent, so only an agent template keeps one.
    const agent = known.get(templateId)?.kind === 'agent' ? fromAgentFields(s.agent) : null
    return {
      id,
      kind: 'upkeep',
      templateId,
      weekdays,
      times: [...new Set(s.times)].sort(),
      enabled: s.enabled,
      ...(Object.keys(s.options).length > 0 && { options: { ...s.options } }),
      ...(agent && { agent })
    }
  }
  const out = jobs.map((job) =>
    known.has(job.templateId) ? fromState(job.templateId, job.id) : job
  )
  for (const template of familiar.upkeepTemplates) {
    if (state.upkeep[template.id].enabled && !jobs.some((j) => j.templateId === template.id)) {
      out.push(fromState(template.id, template.id))
    }
  }
  return out
}
/** The schedule as the form opened, so an untouched one isn't sent (and doesn't need re-approval). */
let openedSchedule = ''

function formSchedule(): MandateSchedule {
  return {
    timezone: state.timezone,
    workingHours: state.useWorkingHours ? { start: state.workStart, end: state.workEnd } : null,
    quietPeriods: state.quietPeriods.map((q) => ({ start: q.start, end: q.end })),
    offerCatchUp: state.offerCatchUp,
    jobs: formJobs()
  }
}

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
      checks: [...(m?.checks ?? [])],
      runsPerDay: m?.allowance.runsPerDay ?? 0,
      runTimeoutMinutes: m?.allowance.runTimeoutMinutes ?? 0,
      dailyCapUsd: m?.allowance.dailyCapUsd ?? 0,
      claudeBilling: m ? claudeBillingOf(m.allowance) : DEFAULT_CLAUDE_BILLING,
      agent: agentFields(m?.agent),
      routingProfile: m?.routingProfile || DEFAULT_PROFILE,
      overrides: Object.fromEntries(
        OVERRIDABLE.map((cls) => [cls, m?.tierOverrides[cls] ?? INHERIT])
      ) as Record<ActionClass, OverrideChoice>
    })
    checksTouched.value = false
    const schedule = m?.schedule ?? defaultMandateSchedule()
    jobs = schedule.jobs
    Object.assign(state, {
      timezone: schedule.timezone,
      useWorkingHours: schedule.workingHours !== null,
      workStart: schedule.workingHours?.start ?? '09:00',
      workEnd: schedule.workingHours?.end ?? '17:00',
      quietPeriods: schedule.quietPeriods.map((q) => ({ ...q })),
      offerCatchUp: schedule.offerCatchUp,
      upkeep: Object.fromEntries(
        familiar.upkeepTemplates.map((t) => [
          t.id,
          jobState(
            t,
            jobs.find((j) => j.templateId === t.id)
          )
        ])
      )
    })
    openedSchedule = JSON.stringify(formSchedule())
  },
  { immediate: true }
)

const ABSOLUTE = /^(\/|[a-zA-Z]:[\\/]|\\\\)/

/** A new mandate's checks: the project's `lint` and `typecheck` scripts, where it has them. */
async function suggestedChecks(root: string): Promise<string[]> {
  if (!ABSOLUTE.test(root)) return []
  try {
    const pkg = JSON.parse(
      await window.api.fsReadFile(`${root.replace(/[\\/]+$/, '')}/package.json`)
    )
    const scripts: Record<string, unknown> = pkg?.scripts ?? {}
    return ['lint', 'typecheck'].filter((s) => s in scripts).map((s) => `npm run ${s}`)
  } catch {
    // No package.json, or one that won't parse: no suggestion.
    return []
  }
}

// A new mandate follows its project's scripts until you edit the list. After
// the fill above, so a reopened form reads its fresh state.
watch(
  () => (editing.value || !open.value ? null : state.projectRoot.trim()),
  async (root) => {
    if (root === null || checksTouched.value) return
    const suggested = await suggestedChecks(root)
    if (!checksTouched.value && !editing.value && state.projectRoot.trim() === root) {
      state.checks = suggested
    }
  },
  { immediate: true }
)

function validate(s: Partial<typeof state>): FormError[] {
  const errors: FormError[] = []
  if (!s.name?.trim()) errors.push({ name: 'name', message: 'Give the mandate a name' })
  if (!s.projectRoot?.trim()) {
    errors.push({ name: 'projectRoot', message: "Enter the project's folder" })
  } else if (!ABSOLUTE.test(s.projectRoot.trim())) {
    errors.push({ name: 'projectRoot', message: 'Use an absolute path' })
  }
  const badWindow = (w: WallTimeWindow): string | null => {
    const start = parseWallTime(w.start)
    const end = parseWallTime(w.end)
    if (start === null || end === null) return 'Enter a start and end time'
    return start === end ? "Start and end can't be the same" : null
  }
  if (!s.timezone) errors.push({ name: 'timezone', message: 'Pick a time zone' })
  if (s.useWorkingHours) {
    const message = badWindow({ start: s.workStart ?? '', end: s.workEnd ?? '' })
    if (message) errors.push({ name: 'workingHours', message })
  }
  const badQuiet = (s.quietPeriods ?? []).map(badWindow).find(Boolean)
  if (badQuiet) errors.push({ name: 'quietPeriods', message: badQuiet })
  for (const template of familiar.upkeepTemplates) {
    const job = s.upkeep?.[template.id]
    if (!job?.enabled) continue
    if (!job.weekdays.length) {
      errors.push({ name: 'upkeep', message: `Pick at least one day for ${template.title}` })
    } else if (!job.times.length || job.times.some((t) => parseWallTime(t) === null)) {
      errors.push({ name: 'upkeep', message: `Enter the times ${template.title} runs at` })
    }
  }
  const checks = (s.checks ?? []).map((c) => c.trim()).filter(Boolean)
  const repeated = checks.find((c, i) => checks.indexOf(c) !== i)
  if (repeated) errors.push({ name: 'checks', message: `"${repeated}" is in the list twice` })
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
      dailyCapUsd: state.dailyCapUsd,
      claudeBilling: state.claudeBilling
    },
    agent: fromAgentFields(state.agent),
    routingProfile: state.routingProfile === DEFAULT_PROFILE ? null : state.routingProfile,
    tierOverrides: Object.fromEntries(
      Object.entries(state.overrides).filter(([, tier]) => tier !== INHERIT)
    ),
    checks: state.checks.map((c) => c.trim()).filter(Boolean)
  }
  const schedule = formSchedule()
  if (JSON.stringify(schedule) !== openedSchedule) input.schedule = schedule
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
