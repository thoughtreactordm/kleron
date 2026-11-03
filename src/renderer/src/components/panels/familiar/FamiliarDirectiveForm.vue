<template>
  <!-- The form wraps the whole modal so every step shares one state and one set
       of errors: inject follows the component tree through UModal's teleport,
       and the Save button reaches the form through its `form` attribute. -->
  <UForm
    id="familiar-directive"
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
      close-label="Close directive editor"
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
              {{ editing ? 'Edit directive' : 'New directive' }}
              <template v-if="access"> · {{ access.name }}</template>
            </span>
          </div>
        </div>
      </template>

      <template #sidebar-footer>
        <UAlert
          :icon="approvalRule.icon"
          :color="approvalRule.color"
          variant="subtle"
          :description="approvalRule.text"
        />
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
            placeholder="Research"
            autofocus
            class="w-full"
          />
        </UFormField>

        <UFormField
          label="Purpose"
          name="purpose"
          description="One line on what it's for. Filing reads it to pick a directive for a request."
        >
          <UInput
            v-model="state.purpose"
            placeholder="Digs into questions and writes up what it finds"
            class="w-full"
          />
        </UFormField>

        <UFormField
          label="Card labels"
          name="matchLabels"
          description="Requests about cards with any of these labels file here."
        >
          <UInputTags
            v-model="state.matchLabels"
            placeholder="Add label…"
            icon="i-lucide-tag"
            add-on-blur
            class="w-full"
          />
        </UFormField>

        <UFormField
          label="Workstreams"
          name="matchWorkstreams"
          description="Requests about cards in these workstreams file here."
        >
          <UInputTags
            v-model="state.matchWorkstreams"
            placeholder="WS31"
            icon="i-lucide-layers"
            add-on-blur
            class="w-full"
          />
        </UFormField>

        <UFormField
          label="Sources"
          name="matchSources"
          description="Requests from these entry points file here."
        >
          <UCheckboxGroup
            v-model="state.matchSources"
            :items="SOURCE_ITEMS"
            orientation="horizontal"
          />
        </UFormField>

        <UFormField
          label="Event kinds"
          name="matchEvents"
          description="Event requests of these kinds file here, if this directive is no broader than the default: event content comes from outside."
        >
          <UInputTags
            v-model="state.matchEvents"
            placeholder="check-failed"
            icon="i-lucide-radio-tower"
            add-on-blur
            class="w-full"
          />
        </UFormField>

        <UFormField
          label="Board triggers"
          name="matchBoard"
          description="A card that gains one of these labels, or enters one of these columns, opens a request here with the card pinned. Needs the Board source on in the project access."
        >
          <div class="flex flex-col gap-2">
            <USelectMenu
              v-model="state.boardLabels"
              :items="boardLabelItems"
              multiple
              create-item
              placeholder="Labels"
              icon="i-lucide-tag"
              :search-input="{ placeholder: 'Add label…' }"
              class="w-full"
              @create="(label: string) => state.boardLabels.push(label.trim())"
            />
            <USelectMenu
              v-model="state.boardColumns"
              :items="boardColumnItems"
              value-key="value"
              multiple
              placeholder="Columns"
              icon="i-lucide-columns-3"
              class="w-full"
            />
          </div>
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

        <!-- Recurring requests (spec-familiar-p3 §4.2): added by asking Familiar, edited here -->
        <UFormField
          label="Scheduled requests"
          name="requests"
          :description="`Each opens a request at its times, in this zone. Ask ${familiar.name} to add one (“every weekday at 8, summarize open PRs”). More days or times wait for your Approve again.`"
        >
          <p
            v-if="!state.requests.length"
            class="mt-1 text-sm text-muted"
          >
            None yet.
          </p>
          <div
            v-else
            class="mt-1 flex flex-col gap-3"
          >
            <UCard
              v-for="(job, index) in state.requests"
              :key="job.id"
              variant="outline"
              :ui="{ body: 'p-3 sm:p-3 flex flex-col gap-3' }"
            >
              <div class="flex items-start gap-2">
                <USwitch
                  v-model="job.enabled"
                  aria-label="Scheduled request on"
                  class="mt-1.5"
                />
                <UTextarea
                  v-model="job.text"
                  :rows="1"
                  autoresize
                  :maxlength="REQUEST_JOB_TEXT_MAX"
                  aria-label="What it asks"
                  class="flex-1"
                />
                <UButton
                  icon="i-lucide-trash-2"
                  color="neutral"
                  variant="ghost"
                  size="sm"
                  aria-label="Delete scheduled request"
                  @click="state.requests.splice(index, 1)"
                />
              </div>
              <FamiliarCadenceFields
                v-if="job.enabled"
                v-model:weekdays="job.weekdays"
                v-model:times="job.times"
                label="Scheduled request"
              />
            </UCard>
          </div>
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
              <FamiliarCadenceFields
                v-model:weekdays="state.upkeep[template.id].weekdays"
                v-model:times="state.upkeep[template.id].times"
                :label="template.title"
              />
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
                      agentItems('The directive\'s agent', state.upkeep[template.id].agent.agent)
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
        v-else
        class="flex flex-col gap-5"
      >
        <UFormField
          label="Agent"
          name="agent"
          :description="`Swaps the project's agent for this directive's runs, unless a card or an upkeep job names its own. A swap waits for your Approve.`"
        >
          <div class="grid grid-cols-[1fr_9rem] gap-2">
            <USelectMenu
              v-model="state.agent.agent"
              :items="agentItems('The project\'s agent', state.agent.agent)"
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
          label="Routing profile"
          name="routingProfile"
          description="The tier ladder its delegate calls are held to, instead of the project's."
        >
          <USelect
            v-model="state.routingProfile"
            :items="routingItems"
            class="w-full"
          />
        </UFormField>

        <div class="grid grid-cols-2 gap-3">
          <UFormField
            label="Runs per day"
            name="budgetRuns"
            :hint="budgetHints.runs"
          >
            <UInput
              v-model.number="state.budgetRuns"
              type="number"
              :min="0"
              :step="1"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Paid $ per day"
            name="budgetUsd"
            :hint="budgetHints.usd"
          >
            <UInput
              v-model.number="state.budgetUsd"
              type="number"
              :min="0"
              :step="0.5"
              class="w-full"
            />
          </UFormField>
        </div>

        <UFormField
          name="tierOverrides"
          label="Permissions"
          description="Tighten the project's tiers for this directive. It can't loosen them: change the project access for that."
        >
          <div class="mt-1 grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2">
            <template
              v-for="cls in OVERRIDABLE"
              :key="cls"
            >
              <UTooltip :text="ACTION_CLASS_META[cls].examples">
                <span class="truncate text-sm text-default">{{
                  ACTION_CLASS_META[cls].label
                }}</span>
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
      </div>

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
            form="familiar-directive"
            icon="i-lucide-check"
            :label="approvalRule.waits ? 'Save for approval' : 'Save'"
            :loading="saving"
          />
        </div>
      </template>
    </StepperModal>
  </UForm>
</template>

<script setup lang="ts">
/**
 * The directive form (spec-familiar-sidekick SK5, SK6): one scope of work
 * under a project access. Its tiers and budget can only narrow the access. It goes live on save unless it schedules jobs or
 * swaps the agent, which wait for Approve; the sidebar says which applies.
 */
import { computed, reactive, ref, watch } from 'vue'
import type { FormError, FormErrorEvent } from '@nuxt/ui'
import type {
  ActionClass,
  Directive,
  DirectiveInput,
  DirectiveSchedule,
  PolicyTier,
  RequestJob,
  RequestSource,
  ScheduledJob,
  UpkeepJob,
  UpkeepTemplateInfo,
  WallTimeWindow,
  Weekday
} from '@shared/familiar/types'
import { errorMessage, swallowTransient } from '@shared/errorStrategy'
import type { KanbanBoardSnapshot } from '@shared/kanban'
import {
  REQUEST_JOB_TEXT_MAX,
  directiveChangedAsk,
  directiveNeedsApproval,
  runAgentLabel
} from '@shared/familiar/types'
import { DEFAULT_TIERS, isOverridable, stricter } from '@shared/familiar/tiers'
import { composeDirectiveBody, parseDirectiveBody } from '@shared/familiar/directiveBody'
import { defaultDirectiveSchedule, parseWallTime, systemTimeZone } from '@shared/familiar/wallClock'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { notifyError } from '@renderer/utils/notifyError'
import StepperModal, {
  type StepperModalStep,
  type StepperModalStepState
} from '@renderer/components/shared/StepperModal.vue'
import { ACTION_CLASS_META, TIER_META, TIERS } from './familiarFormat'
import FamiliarCadenceFields from './FamiliarCadenceFields.vue'
import { DEFAULT_PROFILE, useRoutingProfiles } from './useRoutingProfiles'
import {
  agentFields,
  fromAgentFields,
  useFamiliarAgents,
  type AgentFields
} from './useFamiliarAgents'

/** USelect stand-in for "the project's tier". */
const INHERIT = 'default'
type OverrideChoice = PolicyTier | typeof INHERIT

const OVERRIDABLE = (Object.keys(DEFAULT_TIERS) as ActionClass[]).filter(isOverridable)

/** The entry points a request can come from (§4.1). */
const SOURCE_ITEMS: { label: string; value: RequestSource }[] = [
  { label: 'Tell Familiar…', value: 'tell' },
  { label: 'Hand to Familiar…', value: 'ui' },
  { label: 'Chat hand-offs', value: 'chat' },
  { label: 'Schedules', value: 'schedule' },
  { label: 'Events', value: 'event' },
  { label: 'Chat app', value: 'connector' }
]

interface DirectiveStep extends StepperModalStep {
  /** Form fields this step owns, so errors map back to it. */
  fields: string[]
}

const STEPS: DirectiveStep[] = [
  {
    key: 'basics',
    label: 'Basics',
    title: 'Name and filing',
    description: 'What it is for',
    icon: 'i-lucide-signpost',
    fields: [
      'name',
      'purpose',
      'matchLabels',
      'matchWorkstreams',
      'matchSources',
      'matchEvents',
      'matchBoard'
    ]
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
    description: 'Hours, catch-ups and requests',
    icon: 'i-lucide-calendar-clock',
    fields: ['timezone', 'workingHours', 'quietPeriods', 'offerCatchUp', 'requests']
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
    key: 'overrides',
    label: 'Overrides',
    title: 'Agent, budget and tiers',
    description: 'Narrower than the project',
    icon: 'i-lucide-shield-check',
    fields: ['agent', 'routingProfile', 'budgetRuns', 'budgetUsd', 'tierOverrides']
  }
]

/** A recurring request as the Schedule step edits it; its pins ride along untouched. */
interface RequestJobState {
  id: string
  text: string
  /** `Weekday` numbers as text, for the checkbox group. */
  weekdays: string[]
  times: string[]
  enabled: boolean
  pins: RequestJob['pins']
}

/** One template's job as the Upkeep step edits it. */
interface UpkeepJobState {
  enabled: boolean
  /** `Weekday` numbers as text, for the checkbox group. */
  weekdays: string[]
  times: string[]
  options: Record<string, number>
  /** The job's agent override; "default" is the directive's. */
  agent: AgentFields
}

const familiar = useFamiliarStore()
const { profileItems, profileName } = useRoutingProfiles()
const { agentItems, effortItems, agentIcon } = useFamiliarAgents()

/** A template's suggested agent, as the override's hint. */
function suggestion(template: UpkeepTemplateInfo): string {
  const hint = template.suggestedAgent
  const label = hint && runAgentLabel({ agentId: hint.id, effort: hint.effort })
  return label
    ? `Overrides the directive's agent for this check. Suggested: ${label}.`
    : "Overrides the directive's agent for this check."
}

const editing = computed<Directive | null>(() => familiar.directiveEditor?.directive ?? null)

/** The project access it narrows: its ceiling bounds the tiers and budget offered. */
const access = computed(() =>
  familiar.accesses.find((a) => a.id === familiar.directiveEditor?.accessId)
)

/** The access's board, for the Board triggers pickers; null until read, or with no board. */
const board = ref<KanbanBoardSnapshot | null>(null)

watch(
  () => familiar.directiveEditor && access.value?.projectRoot,
  async (root) => {
    board.value = null
    if (!root) return
    // Without it the pickers still take typed labels and keep the saved columns.
    board.value = await window.api
      .kanbanGetBoard(root)
      .catch(swallowTransient(null, 'familiar directive form: board'))
  },
  { immediate: true }
)

/** The board's labels plus any saved ones it no longer has. */
const boardLabelItems = computed(() =>
  [...new Set([...(board.value?.cards.flatMap((c) => c.labels) ?? []), ...state.boardLabels])].sort(
    (a, b) => a.localeCompare(b)
  )
)

/** The board's columns, plus any saved column it no longer has. */
const boardColumnItems = computed(() => {
  const columns = board.value?.board.columns ?? []
  const known = new Set(columns.map((c) => c.id))
  return [
    ...columns.map((c) => ({ label: c.title, value: c.id })),
    ...state.boardColumns.filter((id) => !known.has(id)).map((id) => ({ label: id, value: id }))
  ]
})

const open = computed({
  get: () => familiar.directiveEditor !== null,
  set: (value: boolean) => {
    if (!value) familiar.directiveEditor = null
  }
})

const state = reactive({
  name: '',
  purpose: '',
  matchLabels: [] as string[],
  matchWorkstreams: [] as string[],
  matchSources: [] as RequestSource[],
  matchEvents: [] as string[],
  boardLabels: [] as string[],
  boardColumns: [] as string[],
  goals: '',
  exclusions: '',
  acceptance: '',
  agent: agentFields(null),
  routingProfile: DEFAULT_PROFILE,
  /** 0 is no cap of its own: the project's applies. */
  budgetRuns: 0,
  budgetUsd: 0,
  overrides: {} as Record<ActionClass, OverrideChoice>,
  timezone: systemTimeZone(),
  useWorkingHours: false,
  workStart: '09:00',
  workEnd: '17:00',
  quietPeriods: [] as WallTimeWindow[],
  offerCatchUp: false,
  /** Keyed by template id: each template is at most one job, whose id is the template's. */
  upkeep: {} as Record<string, UpkeepJobState>,
  requests: [] as RequestJobState[]
})

/** Every IANA zone, plus the current one if the engine leaves it out (`UTC`). */
const timeZones = computed(() => {
  const zones = Intl.supportedValuesOf('timeZone')
  return zones.includes(state.timezone) ? zones : [state.timezone, ...zones]
})

/** The routing choices, "default" reading as the project's profile. */
const routingItems = computed(() =>
  profileItems(editing.value?.routingProfile ?? null).map((item) =>
    item.value === DEFAULT_PROFILE
      ? { ...item, label: `The project's (${profileName(access.value?.routingProfile ?? null)})` }
      : item
  )
)

/** What 0 falls back to in each budget field: the project's own cap. */
const budgetHints = computed(() => {
  const caps = access.value?.allowance
  return {
    runs: caps?.runsPerDay ? `0 = the project's ${caps.runsPerDay}` : "0 = the project's",
    usd: caps?.dailyCapUsd
      ? `0 = the project's $${caps.dailyCapUsd.toFixed(2)}`
      : "0 = the project's"
  }
})

/** The project's tier for a class: the most a directive may allow. */
function ceiling(cls: ActionClass): PolicyTier {
  return access.value?.tierOverrides[cls] ?? DEFAULT_TIERS[cls]
}

/** The project's tier, then only the stricter ones (SK6). */
function tierItems(cls: ActionClass): { label: string; value: OverrideChoice }[] {
  const top = ceiling(cls)
  return [
    { label: `The project's (${TIER_META[top].label})`, value: INHERIT },
    ...TIERS.filter((tier) => stricter(tier, top)).map((tier) => ({
      label: TIER_META[tier].label,
      value: tier
    }))
  ]
}

/** The jobs as the form opened. Ones with no template here are carried through untouched. */
let jobs: ScheduledJob[] = []

function requestState(job: RequestJob): RequestJobState {
  return {
    id: job.id,
    text: job.text,
    weekdays: job.weekdays.map(String),
    times: [...job.times],
    enabled: job.enabled,
    pins: job.pins
  }
}

function jobState(template: UpkeepTemplateInfo, job: UpkeepJob | undefined): UpkeepJobState {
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
 * The jobs to save: each existing upkeep job in its place, updated from the
 * Upkeep step, then a job for each template switched on for the first time,
 * then the scheduled requests the Schedule step kept. An upkeep job switched
 * off stays, disabled, so its schedule keeps its place; a deleted request goes.
 */
function formJobs(): ScheduledJob[] {
  const known = new Map(familiar.upkeepTemplates.map((t) => [t.id, t]))
  const fromState = (templateId: string, id: string): UpkeepJob => {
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
  const upkeep = jobs.filter((j): j is UpkeepJob => j.kind === 'upkeep')
  const out: ScheduledJob[] = upkeep.map((job) =>
    known.has(job.templateId) ? fromState(job.templateId, job.id) : job
  )
  for (const template of familiar.upkeepTemplates) {
    if (state.upkeep[template.id].enabled && !upkeep.some((j) => j.templateId === template.id)) {
      out.push(fromState(template.id, template.id))
    }
  }
  for (const r of state.requests) {
    out.push({
      id: r.id,
      kind: 'request',
      text: r.text.trim(),
      pins: r.pins,
      weekdays: [...new Set(r.weekdays.map(Number) as Weekday[])].sort(),
      times: [...new Set(r.times)].sort(),
      enabled: r.enabled
    })
  }
  return out
}

/** The schedule as the form opened, so an untouched one isn't sent (and doesn't need re-approval). */
let openedSchedule = ''

function formSchedule(): DirectiveSchedule {
  return {
    timezone: state.timezone,
    workingHours: state.useWorkingHours ? { start: state.workStart, end: state.workEnd } : null,
    quietPeriods: state.quietPeriods.map((q) => ({ start: q.start, end: q.end })),
    offerCatchUp: state.offerCatchUp,
    jobs: formJobs()
  }
}

/** The schedule a save sends: the form's when you changed it, else undefined (kept). */
function changedSchedule(): DirectiveSchedule | undefined {
  const schedule = formSchedule()
  return JSON.stringify(schedule) !== openedSchedule ? schedule : undefined
}

/**
 * Which SK6 rule this save falls under, mirroring `saveDirective`: one that
 * schedules or swaps the agent waits for Approve when it is new or either
 * changed; anything else only narrows, so it is live on save.
 */
const approvalRule = computed(() => {
  const prior = editing.value
  const agent = fromAgentFields(state.agent)
  const schedule = changedSchedule() ?? prior?.schedule ?? null
  const next = { agent: agent ?? undefined, schedule }
  const asks = directiveNeedsApproval(next)
  // Only a loosening schedule edit goes back for Approve (P4).
  const waits = asks && (directiveChangedAsk(prior, next) || prior?.approvedAt == null)
  if (waits) {
    return {
      waits,
      icon: 'i-lucide-file-pen-line',
      color: 'warning' as const,
      text: `It schedules jobs or swaps the agent, so it waits for your Approve before ${familiar.name} runs it.`
    }
  }
  return {
    waits,
    icon: 'i-lucide-circle-play',
    color: 'success' as const,
    text: asks
      ? 'Its schedule and agent are approved already, so it stays live when you save.'
      : 'It only narrows the project access, so it goes live as soon as you save.'
  }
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

// Fill the form each time it opens: from the directive, or blank under its access.
watch(
  () => familiar.directiveEditor,
  (editor) => {
    if (!editor) return
    const d = editor.directive
    stepIndex.value = Math.max(
      0,
      STEPS.findIndex((step) => step.key === editor.step)
    )
    Object.assign(state, {
      name: d?.name ?? '',
      purpose: d?.purpose ?? '',
      matchLabels: [...(d?.match?.labels ?? [])],
      matchWorkstreams: [...(d?.match?.workstreams ?? [])],
      matchSources: [...(d?.match?.sources ?? [])],
      matchEvents: [...(d?.match?.events ?? [])],
      boardLabels: [...(d?.match?.board?.labels ?? [])],
      boardColumns: [...(d?.match?.board?.columns ?? [])],
      ...parseDirectiveBody(d?.body ?? ''),
      agent: agentFields(d?.agent),
      routingProfile: d?.routingProfile || DEFAULT_PROFILE,
      budgetRuns: d?.budget?.runsPerDay ?? 0,
      budgetUsd: d?.budget?.dailyCapUsd ?? 0,
      // A tier the project has since tightened past reads as the project's.
      overrides: Object.fromEntries(
        OVERRIDABLE.map((cls) => {
          const tier = d?.tierOverrides?.[cls]
          return [cls, tier && stricter(tier, ceiling(cls)) ? tier : INHERIT]
        })
      ) as Record<ActionClass, OverrideChoice>
    })
    const schedule = d?.schedule ?? defaultDirectiveSchedule()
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
            jobs.find((j): j is UpkeepJob => j.kind === 'upkeep' && j.templateId === t.id)
          )
        ])
      ),
      requests: jobs.filter((j): j is RequestJob => j.kind === 'request').map(requestState)
    })
    openedSchedule = JSON.stringify(formSchedule())
  },
  { immediate: true }
)

function validate(s: Partial<typeof state>): FormError[] {
  const errors: FormError[] = []
  if (!s.name?.trim()) errors.push({ name: 'name', message: 'Give the directive a name' })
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
  for (const job of s.requests ?? []) {
    if (!job.text.trim()) {
      errors.push({ name: 'requests', message: 'Say what each scheduled request asks' })
    } else if (job.enabled && !job.weekdays.length) {
      errors.push({ name: 'requests', message: 'Pick at least one day for each scheduled request' })
    } else if (
      job.enabled &&
      (!job.times.length || job.times.some((t) => parseWallTime(t) === null))
    ) {
      errors.push({ name: 'requests', message: 'Enter the times each scheduled request runs at' })
    }
  }
  // SK6: a sub-budget stays inside the project's caps; 0 on the project is its default cap.
  const caps = access.value?.allowance
  const budget = [
    ['budgetRuns', s.budgetRuns, caps?.runsPerDay ?? 0, `${caps?.runsPerDay} runs a day`],
    ['budgetUsd', s.budgetUsd, caps?.dailyCapUsd ?? 0, `$${caps?.dailyCapUsd.toFixed(2)} a day`]
  ] as const
  for (const [name, n, cap, most] of budget) {
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) {
      errors.push({ name, message: 'Enter 0 or more' })
    } else if (cap > 0 && n > cap) {
      errors.push({ name, message: `The project allows ${most} at most` })
    }
  }
  return errors
}

async function submit(): Promise<void> {
  const prior = editing.value
  const editor = familiar.directiveEditor
  if (!editor) return
  const match = {
    ...(state.matchLabels.length && { labels: [...state.matchLabels] }),
    ...(state.matchWorkstreams.length && { workstreams: [...state.matchWorkstreams] }),
    ...(state.matchSources.length && { sources: [...state.matchSources] }),
    ...(state.matchEvents.length && { events: [...state.matchEvents] }),
    ...((state.boardLabels.length || state.boardColumns.length) && {
      board: {
        ...(state.boardLabels.length && { labels: [...state.boardLabels] }),
        ...(state.boardColumns.length && { columns: [...state.boardColumns] })
      }
    })
  }
  const budget = {
    ...(state.budgetRuns > 0 && { runsPerDay: state.budgetRuns }),
    ...(state.budgetUsd > 0 && { dailyCapUsd: state.budgetUsd })
  }
  const input: DirectiveInput = {
    ...(prior && { id: prior.id }),
    accessId: editor.accessId,
    name: state.name.trim(),
    purpose: state.purpose,
    body: composeDirectiveBody(state),
    match: Object.keys(match).length ? match : null,
    agent: fromAgentFields(state.agent),
    routingProfile: state.routingProfile === DEFAULT_PROFILE ? null : state.routingProfile,
    tierOverrides: Object.fromEntries(
      Object.entries(state.overrides).filter(([, tier]) => tier !== INHERIT)
    ),
    budget: Object.keys(budget).length ? budget : null
  }
  const schedule = changedSchedule()
  if (schedule) input.schedule = schedule
  saving.value = true
  try {
    const saved = await familiar.saveDirective(input)
    familiar.directiveEditor = null
    useToast().add({
      title: prior ? 'Directive saved' : 'Directive added',
      description:
        saved.status === 'draft'
          ? `Approve ${saved.name} on the Directives tab to let ${familiar.name} run it.`
          : `${saved.name} is live.`,
      color: saved.status === 'draft' ? 'warning' : 'success',
      icon: 'i-lucide-scroll-text'
    })
  } catch (error) {
    notifyError({
      title: "Couldn't save the directive",
      error,
      description: `${errorMessage(error)} Fix it and save again; the form keeps your changes.`
    })
  } finally {
    saving.value = false
  }
}
</script>
