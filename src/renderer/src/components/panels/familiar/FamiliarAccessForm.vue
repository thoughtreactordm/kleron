<template>
  <!-- The form wraps the whole modal so every step shares one state and one set
       of errors: inject follows the component tree through UModal's teleport,
       and the Save button reaches the form through its `form` attribute. -->
  <UForm
    id="familiar-access"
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
      close-label="Close project access editor"
      @select="goTo"
    >
      <template #brand>
        <div class="flex items-center gap-2.5">
          <UIcon
            name="i-lucide-shield-half"
            class="size-7 text-primary"
          />
          <div class="flex min-w-0 flex-col gap-1">
            <span
              class="truncate font-mono text-base leading-none font-semibold tracking-tight text-highlighted"
            >
              {{ familiar.name }}
            </span>
            <span class="type-micro leading-none tracking-widest text-muted uppercase">
              {{ editing ? 'Edit project access' : 'New project access' }}
            </span>
          </div>
        </div>
      </template>

      <template #sidebar-footer>
        <p class="type-supporting text-muted">
          {{
            editing && editing.status !== 'draft'
              ? `Changing the project, allowance, agent, checks or tiers, or switching on an event source, sends this access back for approval. Its directives' runs wait until you approve it again.`
              : `Saved as a draft with Sidekick as its default directive. ${familiar.name} works it only after you approve it.`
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
            placeholder="Kleron"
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
          name="channels"
          :description="`Approvals, parked runs, finished requests and the brief reach your phone while phone notifications are on in Settings → Notifications. Titles and counts only.${pushOn ? '' : ' They are off there now.'}`"
        >
          <USwitch
            v-model="state.push"
            label="Push this project's notices"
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
          label="Default agent"
          name="agent"
          :description="`What its directives' runs use, unless a directive, a card or an upkeep job names its own. Opus 5.5 suits goal runs; most upkeep needs less. Route through the profile lets the routing profile pick each run's model, falling back to Claude default. Only ${verifiedBrandNames} for now: other agents join once a live ${familiar.name} run has proved them.`"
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

      <div
        v-else-if="current.key === 'checks'"
        class="flex flex-col gap-5"
      >
        <UFormField
          name="checks"
          label="Step checks"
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
          label="Human labels"
          name="humanLabels"
          :description="`Cards with any of these labels, or verification, stay for you: ${familiar.name} skips them when it works a workstream.`"
        >
          <UInputTags
            v-model="state.humanLabels"
            placeholder="Add label…"
            icon="i-lucide-tag"
            add-on-blur
            class="w-full"
          />
        </UFormField>
      </div>

      <div
        v-else-if="current.key === 'events'"
        class="flex flex-col gap-5"
      >
        <UFormField
          name="eventSources"
          :description="`Each source opens a request when it sees something, and ${familiar.name} diagnoses it in Ask mode. Event content comes from outside, so it files only into directives no broader than the default. All off until you switch them on; switching one on sends the access back for approval. At most ${eventsDailyCap} requests per source a day.`"
        >
          <div class="mt-1 flex flex-col gap-3">
            <USwitch
              v-for="item in EVENT_SOURCE_ITEMS"
              :key="item.value"
              :model-value="state.eventSources.includes(item.value)"
              :label="item.label"
              :description="item.description"
              @update:model-value="(on: boolean) => toggleEventSource(item.value, on)"
            />
          </div>
        </UFormField>
      </div>

      <div
        v-else
        class="flex flex-col gap-5"
      >
        <UFormField
          name="tierOverrides"
          description="Loosen or tighten the global policy for this project. Its directives can only tighten these further. Money and config always stay Never."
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

        <UFormField
          label="Trusted MCP servers"
          name="trustedMcp"
          :description="`MCP tools whose names start with a read verb (${readVerbs}) never ask. Trust a server to cover the rest of its tools: Reads treats them all as reads, All tools runs them unasked and tells you in the feed. ${familiar.name}'s own tools and claude.ai connectors keep their own rules.`"
        >
          <div class="mt-1 flex flex-col gap-2">
            <div
              v-for="(trust, index) in state.trustedMcp"
              :key="index"
              class="flex items-center gap-1"
            >
              <USelectMenu
                v-model="trust.server"
                :items="serverItems"
                create-item
                placeholder="Pick or type a server"
                :search-input="{ placeholder: 'Server name…' }"
                aria-label="MCP server"
                class="flex-1"
                @create="(name: string) => (trust.server = name.trim())"
              />
              <USelect
                v-model="trust.level"
                :items="TRUST_ITEMS"
                aria-label="Trust level"
                class="w-32"
              />
              <UButton
                icon="i-lucide-x"
                color="neutral"
                variant="ghost"
                size="sm"
                aria-label="Remove server"
                @click="state.trustedMcp.splice(index, 1)"
              />
            </div>
            <p
              v-if="!state.trustedMcp.length"
              class="text-sm text-muted"
            >
              No trusted servers. Other MCP tools ask for your approval.
            </p>
            <UButton
              label="Add server"
              icon="i-lucide-plus"
              color="neutral"
              variant="soft"
              size="sm"
              class="self-start"
              @click="state.trustedMcp.push({ server: '', level: 'read' })"
            />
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
            form="familiar-access"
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
/**
 * The Project access form (spec-familiar-sidekick SK5): one project's ceiling,
 * meaning what Familiar may spend and do there. Its directives are
 * edited in `FamiliarDirectiveForm` and can only narrow it. A change to what it
 * may spend or do sends it back for approval (§7).
 */
import { computed, reactive, ref, watch } from 'vue'
import type { FormError, FormErrorEvent } from '@nuxt/ui'
import type {
  ActionClass,
  ClaudeBilling,
  EventSourceId,
  McpTrust,
  PolicyTier,
  ProjectAccess,
  ProjectAccessInput
} from '@shared/familiar/types'
import { errorMessage } from '@shared/errorStrategy'
import {
  DEFAULT_CLAUDE_BILLING,
  EVENT_SOURCE_IDS,
  FAMILIAR_VERIFIED_BRANDS,
  claudeBillingOf
} from '@shared/familiar/types'
import { agentBrandLabel } from '@shared/agentBrands'
import { DEFAULT_TIERS, MCP_READ_VERBS, isOverridable, mcpServerKey } from '@shared/familiar/tiers'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useSettingsStore } from '@renderer/stores/settings'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { notifyError } from '@renderer/utils/notifyError'
import StepperModal, {
  type StepperModalStep,
  type StepperModalStepState
} from '@renderer/components/shared/StepperModal.vue'
import {
  ACTION_CLASS_META,
  CLAUDE_BILLING_META,
  EVENT_SOURCE_META,
  MCP_TRUST_META,
  TIER_META,
  TIERS
} from './familiarFormat'
import { DEFAULT_PROFILE, useRoutingProfiles } from './useRoutingProfiles'
import { agentFields, fromAgentFields, useFamiliarAgents } from './useFamiliarAgents'

/** USelect stand-in for "use the global tier". */
const INHERIT = 'default'
type OverrideChoice = PolicyTier | typeof INHERIT

const OVERRIDABLE = (Object.keys(DEFAULT_TIERS) as ActionClass[]).filter(isOverridable)

/** The trust levels, reads first. */
const TRUST_ITEMS = (['read', 'all'] as const).map((value) => ({
  value,
  ...MCP_TRUST_META[value]
}))

const readVerbs = MCP_READ_VERBS.join(', ')

/** One switch per event source (spec-familiar-p3 §4.4), in the registry's order. */
const EVENT_SOURCE_ITEMS = EVENT_SOURCE_IDS.map((value) => ({ value, ...EVENT_SOURCE_META[value] }))

/** One line per Claude billing mode (WS31-25), the default first. */
const BILLING_ITEMS = (['overflow', 'subscription', 'api'] as const).map((value) => ({
  value,
  ...CLAUDE_BILLING_META[value]
}))

interface AccessStep extends StepperModalStep {
  /** Form fields this step owns, so errors map back to it. */
  fields: string[]
}

const STEPS: AccessStep[] = [
  {
    key: 'basics',
    label: 'Basics',
    title: 'Name and project',
    description: 'Where it works',
    icon: 'i-lucide-folder-git-2',
    fields: ['name', 'projectRoot', 'channels']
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
    fields: ['checks', 'humanLabels']
  },
  {
    key: 'tiers',
    label: 'Permissions',
    title: 'Tier overrides',
    description: 'What it may do unasked',
    icon: 'i-lucide-shield-check',
    fields: ['tierOverrides', 'trustedMcp']
  },
  {
    key: 'events',
    label: 'Events',
    title: 'Event sources',
    description: 'What opens a request',
    icon: 'i-lucide-radio-tower',
    fields: ['eventSources']
  }
]

const familiar = useFamiliarStore()
const settings = useSettingsStore()
const workspace = useWorkspaceStore()
const { profileItems } = useRoutingProfiles()
const { agentItems, effortItems, agentIcon } = useFamiliarAgents()

const verifiedBrandNames = FAMILIAR_VERIFIED_BRANDS.map(agentBrandLabel).join(', ')

const settingTimeout = computed(() => `${settings.get('familiar.runTimeoutMinutes')} min`)
const settingCap = computed(() => settings.get('familiar.defaultDailyCapUsd') as number)
const eventsDailyCap = computed(() => settings.get('familiar.events.dailyCap') as number)
const pushOn = computed(() => settings.get('notifications.ntfy.enabled') as boolean)
const settingCheckTimeout = computed(
  () => `${settings.get('familiar.chain.checkTimeoutMinutes')} min`
)

const editing = computed<ProjectAccess | null>(() =>
  familiar.accessEditor && familiar.accessEditor !== 'new' ? familiar.accessEditor : null
)

const open = computed({
  get: () => familiar.accessEditor !== null,
  set: (value: boolean) => {
    if (!value) familiar.accessEditor = null
  }
})

const state = reactive({
  name: '',
  projectRoot: '',
  runsPerDay: 0,
  runTimeoutMinutes: 0,
  dailyCapUsd: 0,
  claudeBilling: DEFAULT_CLAUDE_BILLING as ClaudeBilling,
  agent: agentFields(null),
  routingProfile: DEFAULT_PROFILE,
  overrides: {} as Record<ActionClass, OverrideChoice>,
  checks: [] as string[],
  humanLabels: [] as string[],
  trustedMcp: [] as McpTrust[],
  eventSources: [] as EventSourceId[],
  push: true,
  /** No switch until WS32-4; kept so a save doesn't drop the chat app from `channels`. */
  connector: true
})

function toggleEventSource(id: EventSourceId, on: boolean): void {
  const rest = state.eventSources.filter((s) => s !== id)
  state.eventSources = on ? EVENT_SOURCE_IDS.filter((s) => s === id || rest.includes(s)) : rest
}

/** Server names Kleron knows for the project (its configs and past runs), for the picker. */
const knownServers = ref<string[]>([])

const serverItems = computed(() => {
  const names = [...knownServers.value, ...state.trustedMcp.map((t) => t.server)]
  return [...new Set(names.filter(Boolean))].sort((a, b) => a.localeCompare(b))
})

watch(
  () => (open.value ? state.projectRoot.trim() : null),
  async (root) => {
    if (root === null) return
    try {
      knownServers.value = await familiar.mcpServers(root || null, editing.value?.id)
    } catch {
      // Suggestions only: the picker still takes a typed name.
      knownServers.value = []
    }
  },
  { immediate: true }
)

/** You edited the checks, so a new access's project no longer refills them. */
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

// Fill the form each time it opens: from the access, or blank for a draft on the open project.
watch(
  () => familiar.accessEditor,
  (editor) => {
    if (!editor) return
    const a = editor === 'new' ? null : editor
    stepIndex.value = 0
    Object.assign(state, {
      name: a?.name ?? '',
      projectRoot:
        a?.projectRoot ?? workspace.folders.find((f) => f.id === workspace.pmRootId)?.path ?? '',
      checks: [...(a?.checks ?? [])],
      humanLabels: [...(a?.humanLabels ?? [])],
      trustedMcp: (a?.trustedMcp ?? []).map((t) => ({ ...t })),
      eventSources: [...(a?.eventSources ?? [])],
      push: a ? a.channels.includes('push') : true,
      connector: a ? a.channels.includes('connector') : true,
      runsPerDay: a?.allowance.runsPerDay ?? 0,
      runTimeoutMinutes: a?.allowance.runTimeoutMinutes ?? 0,
      dailyCapUsd: a?.allowance.dailyCapUsd ?? 0,
      claudeBilling: a ? claudeBillingOf(a.allowance) : DEFAULT_CLAUDE_BILLING,
      agent: agentFields(a?.agent),
      routingProfile: a?.routingProfile || DEFAULT_PROFILE,
      overrides: Object.fromEntries(
        OVERRIDABLE.map((cls) => [cls, a?.tierOverrides[cls] ?? INHERIT])
      ) as Record<ActionClass, OverrideChoice>
    })
    checksTouched.value = false
  },
  { immediate: true }
)

const ABSOLUTE = /^(\/|[a-zA-Z]:[\\/]|\\\\)/

/** A new access's checks: the project's `lint` and `typecheck` scripts, where it has them. */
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

// A new access follows its project's scripts until you edit the list. After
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
  if (!s.name?.trim()) errors.push({ name: 'name', message: 'Give the project access a name' })
  if (!s.projectRoot?.trim()) {
    errors.push({ name: 'projectRoot', message: "Enter the project's folder" })
  } else if (!ABSOLUTE.test(s.projectRoot.trim())) {
    errors.push({ name: 'projectRoot', message: 'Use an absolute path' })
  }
  const checks = (s.checks ?? []).map((c) => c.trim()).filter(Boolean)
  const repeated = checks.find((c, i) => checks.indexOf(c) !== i)
  if (repeated) errors.push({ name: 'checks', message: `"${repeated}" is in the list twice` })
  const servers = (s.trustedMcp ?? []).map((t) => mcpServerKey(t.server)).filter(Boolean)
  if (servers.some((k, i) => servers.indexOf(k) !== i)) {
    errors.push({ name: 'trustedMcp', message: 'A server is in the list twice' })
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
  const input: ProjectAccessInput = {
    ...(prior && { id: prior.id }),
    name: state.name.trim(),
    projectRoot: state.projectRoot.trim(),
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
    checks: state.checks.map((c) => c.trim()).filter(Boolean),
    humanLabels: [...state.humanLabels],
    trustedMcp: state.trustedMcp
      .map((t) => ({ server: t.server.trim(), level: t.level }))
      .filter((t) => t.server),
    eventSources: [...state.eventSources],
    channels: [
      'desktop',
      ...(state.push ? (['push'] as const) : []),
      ...(state.connector ? (['connector'] as const) : [])
    ]
  }
  saving.value = true
  try {
    const saved = await familiar.saveAccess(input)
    familiar.accessEditor = null
    const reapprove = prior && prior.status !== 'draft' && saved.status === 'draft'
    useToast().add({
      title: prior ? 'Project access saved' : 'Project access drafted',
      description:
        saved.status !== 'draft'
          ? saved.name
          : reapprove
            ? `${saved.name} needs your approval again before its directives run.`
            : `Approve ${saved.name} on the Directives tab to let ${familiar.name} work there.`,
      color: saved.status === 'draft' ? 'warning' : 'success',
      icon: 'i-lucide-shield-half'
    })
  } catch (error) {
    notifyError({
      title: "Couldn't save the project access",
      error,
      description: `${errorMessage(error)} Fix it and save again; the form keeps your changes.`
    })
  } finally {
    saving.value = false
  }
}
</script>
