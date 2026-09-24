<template>
  <p
    v-show="anyVisible"
    class="type-section-label text-muted pt-2"
  >
    Smart Routing
  </p>
  <UFormField
    v-show="vis('agents.delegator.router.enabled')"
    label="Smart Routing"
    description="When an agent calls kleron_delegate without a model, profile the task and pick a delegate from the tier ladder below — local for simple read-and-digest work, stronger tiers for code and reasoning. An explicit model is never rerouted."
  >
    <USwitch
      v-model="routerEnabled"
      :disabled="!delegatorEnabled"
    />
  </UFormField>

  <div
    v-show="vis('agents.delegator.router.ladder')"
    :class="{ 'opacity-40 pointer-events-none': !active }"
    class="space-y-3"
  >
    <div class="flex items-start justify-between gap-4">
      <div>
        <p class="text-sm font-medium text-highlighted">Tier Ladder</p>
        <p class="text-sm text-muted">
          Ordered models per tier. The router takes the first runnable model that can do the task,
          and escalates up the ladder on failure.
        </p>
      </div>
      <div class="flex shrink-0 gap-2">
        <UButton
          icon="i-lucide-refresh-cw"
          size="sm"
          color="neutral"
          variant="ghost"
          :loading="statusLoading"
          aria-label="Recheck which models can run"
          @click="loadStatus"
        />
        <UButton
          icon="i-lucide-sparkles"
          label="Suggest from catalog"
          size="sm"
          color="neutral"
          variant="subtle"
          :loading="suggesting"
          @click="suggest"
        />
      </div>
    </div>

    <UAlert
      v-if="status?.issues.length"
      color="warning"
      variant="subtle"
      icon="i-lucide-triangle-alert"
      title="Ladder problems"
    >
      <template #description>
        <ul class="list-disc pl-4">
          <li
            v-for="issue in status.issues"
            :key="`${issue.tier}:${issue.id}`"
          >
            {{ issue.message }}
          </li>
        </ul>
      </template>
    </UAlert>

    <div
      v-for="tier in TIERS"
      :key="tier"
      class="rounded-md border border-default p-3 space-y-2"
    >
      <div class="flex items-center gap-2">
        <UBadge
          :color="TIER_COLOR[tier]"
          variant="subtle"
          :label="TIER_LABEL[tier]"
        />
        <span class="text-xs text-muted">{{ TIER_HINT[tier] }}</span>
      </div>

      <p
        v-if="ladder[tier].length === 0"
        class="text-xs text-dimmed"
      >
        No models yet.
      </p>
      <div
        v-for="(id, i) in ladder[tier]"
        :key="id"
        class="flex items-center gap-2"
      >
        <span class="text-xs text-dimmed w-4 text-right">{{ i + 1 }}</span>
        <span class="font-mono text-xs text-default truncate">{{ id }}</span>
        <div class="flex flex-wrap gap-1 min-w-0 flex-1">
          <UBadge
            v-for="badge in badgesFor(id)"
            :key="badge.label"
            :color="badge.color"
            variant="subtle"
            size="sm"
            :label="badge.label"
          />
        </div>
        <UButton
          icon="i-lucide-arrow-up"
          size="xs"
          color="neutral"
          variant="ghost"
          :disabled="i === 0"
          aria-label="Move up"
          @click="move(tier, i, -1)"
        />
        <UButton
          icon="i-lucide-arrow-down"
          size="xs"
          color="neutral"
          variant="ghost"
          :disabled="i === ladder[tier].length - 1"
          aria-label="Move down"
          @click="move(tier, i, 1)"
        />
        <UButton
          icon="i-lucide-x"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Remove"
          @click="remove(tier, i)"
        />
      </div>

      <USelectMenu
        :model-value="undefined"
        :items="pickerItems(tier)"
        value-key="value"
        :filter-fields="['label', 'value']"
        :placeholder="tier === 'local' ? 'Add an installed Ollama model…' : 'Add a model…'"
        icon="i-lucide-plus"
        size="sm"
        class="w-80"
        @update:model-value="(v) => v && add(tier, String(v))"
      />
    </div>
  </div>

  <UFormField
    v-show="vis('agents.delegator.router.confidenceThreshold')"
    label="Confidence Threshold"
    :description="`When the task profile is less sure than this (${confidenceThreshold.toFixed(2)}), the router moves the task up one tier to be safe.`"
  >
    <USlider
      v-model="confidenceThreshold"
      :min="0"
      :max="1"
      :step="0.05"
      :disabled="!active"
      class="w-64"
    />
  </UFormField>
  <UFormField
    v-show="vis('agents.delegator.router.preferLocal')"
    label="Prefer Local Models"
    description="Send local- or cheap-tier tasks to a local (Ollama) model whenever one in the ladder can take them."
  >
    <USwitch
      v-model="preferLocal"
      :disabled="!active"
    />
  </UFormField>
  <UFormField
    v-show="vis('agents.delegator.router.peerCap')"
    label="Peer Cap"
    description="Keep auto-routed delegates at least one tier below the calling agent, so a Sonnet orchestrator never auto-delegates to another Sonnet-class model. A maxTier hint on the call lifts it."
  >
    <USwitch
      v-model="peerCap"
      :disabled="!active"
    />
  </UFormField>
  <UFormField
    v-show="vis('agents.delegator.router.escalateOnFailure')"
    label="Escalate on Failure"
    description="When an auto-routed delegate fails or times out, rerun it once on the next model up the ladder before reporting the failure."
  >
    <USwitch
      v-model="escalateOnFailure"
      :disabled="!active"
    />
  </UFormField>
  <UFormField
    v-show="vis('agents.delegator.router.sessionBudgetUsd')"
    label="Session Budget (USD)"
    description="Once delegates in one conversation have cost this much, auto-routing only picks local or cheap models. Explicit model ids still run. 0 = no limit."
  >
    <UInput
      v-model.number="sessionBudgetUsd"
      type="number"
      :min="0"
      :step="0.5"
      :disabled="!active"
      class="w-32"
    />
  </UFormField>
  <UFormField
    v-show="vis('agents.delegator.router.dailyBudgetUsd')"
    label="Daily Budget (USD)"
    description="Once delegates across all projects have cost this much today, auto-routing only picks local or cheap models until midnight. Explicit model ids still run. 0 = no limit."
  >
    <UInput
      v-model.number="dailyBudgetUsd"
      type="number"
      :min="0"
      :step="0.5"
      :disabled="!active"
      class="w-32"
    />
  </UFormField>
  <UFormField
    v-show="vis('agents.delegator.router.exposePreviewTool')"
    label="Route Preview Tool"
    description="Give agents the kleron_delegate_route tool, which shows the model the router would pick for a task without running it. For debugging a ladder. Applies to new agent sessions."
  >
    <USwitch
      v-model="exposePreviewTool"
      :disabled="!active"
    />
  </UFormField>

  <div
    v-show="vis('agents.delegator.router.enabled')"
    class="space-y-2"
  >
    <p class="text-sm font-medium text-highlighted">Routing Policy</p>
    <p class="text-sm text-muted">
      Task class × complexity (1 = trivial, 5 = expert) → starting tier, before the confidence bump,
      the tier limits and prefer-local. Read-only.
    </p>
    <p
      v-for="(tier, cls) in CLASS_FLOOR"
      :key="cls"
      class="text-sm text-muted"
    >
      <span class="font-medium text-default">{{ cls }}</span> never routes below
      <UBadge
        :color="TIER_COLOR[tier!]"
        variant="subtle"
        size="sm"
        :label="TIER_LABEL[tier!]"
      />
      when a model at that tier or above can run — small local models miss results when they search
      the repo themselves.
    </p>
    <UTable
      :data="policyRows"
      :columns="policyColumns"
      :ui="{ root: 'rounded-md ring ring-default', td: 'py-1.5', th: 'py-1.5' }"
    >
      <template
        v-for="n in 5"
        :key="n"
        #[`c${n}-cell`]="{ row }"
      >
        <UBadge
          :color="TIER_COLOR[row.original[`c${n}`]]"
          variant="subtle"
          size="sm"
          :label="TIER_LABEL[row.original[`c${n}`]]"
        />
      </template>
    </UTable>
  </div>

  <UModal
    v-model:open="confirmOpen"
    title="Replace the tier ladder?"
    description="Suggest from catalog replaces every tier with a fresh starting point."
  >
    <template #body>
      <div class="space-y-2 text-sm">
        <p
          v-for="tier in TIERS"
          :key="tier"
        >
          <UBadge
            :color="TIER_COLOR[tier]"
            variant="subtle"
            size="sm"
            :label="TIER_LABEL[tier]"
          />
          <span class="font-mono text-xs text-muted ml-2">{{
            pending?.[tier].join(', ') || '—'
          }}</span>
        </p>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          label="Cancel"
          color="neutral"
          variant="ghost"
          @click="confirmOpen = false"
        />
        <UButton
          label="Replace"
          color="primary"
          @click="applyPending"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, ref, watch, type WritableComputedRef } from 'vue'
import type { TableColumn } from '@nuxt/ui'
import { useSettingsStore } from '@renderer/stores/settings'
import type { SettingsSchema } from '@shared/settings/types'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { TIER_COLOR, TIER_LABEL, type TierColor } from '@renderer/utils/delegateTier'
import {
  CLASS_FLOOR,
  DELEGATE_BRAND_OF_AGENT,
  ROUTING_POLICY,
  TASK_CLASSES,
  TIERS,
  type LadderStatus,
  type TaskClass,
  type Tier,
  type TierLadder
} from '@shared/delegate/route'

const props = defineProps<{
  filter?: Set<string> | null
  /** The Delegator master switch; routing does nothing without it. */
  delegatorEnabled: boolean
}>()

const vis = (id: string): boolean => !props.filter || props.filter.has(id)
const anyVisible = computed(() =>
  [
    'agents.delegator.router.enabled',
    'agents.delegator.router.ladder',
    'agents.delegator.router.confidenceThreshold',
    'agents.delegator.router.preferLocal',
    'agents.delegator.router.peerCap',
    'agents.delegator.router.escalateOnFailure',
    'agents.delegator.router.sessionBudgetUsd',
    'agents.delegator.router.dailyBudgetUsd',
    'agents.delegator.router.exposePreviewTool'
  ].some(vis)
)

const settingsStore = useSettingsStore()

function setting<K extends keyof SettingsSchema>(key: K): WritableComputedRef<SettingsSchema[K]> {
  return computed({
    get: () => settingsStore.get(key),
    set: (v) => void settingsStore.set(key, v)
  })
}

const routerEnabled = setting('agents.delegator.router.enabled')
const confidenceThreshold = setting('agents.delegator.router.confidenceThreshold')
const preferLocal = setting('agents.delegator.router.preferLocal')
const peerCap = setting('agents.delegator.router.peerCap')
const escalateOnFailure = setting('agents.delegator.router.escalateOnFailure')
const sessionBudgetUsd = setting('agents.delegator.router.sessionBudgetUsd')
const dailyBudgetUsd = setting('agents.delegator.router.dailyBudgetUsd')
const exposePreviewTool = setting('agents.delegator.router.exposePreviewTool')

const active = computed(() => props.delegatorEnabled && routerEnabled.value)

const TIER_HINT: Record<Tier, string> = {
  local: 'Ollama only — free, private, small tasks',
  cheap: 'Fast, low-cost models',
  standard: 'Capable models for code and review',
  strong: 'Frontier models for the hardest work'
}

// ── Ladder ────────────────────────────────────────────────────────────────

/** The stored ladder with every tier present (hand-edited JSON may omit some). */
const ladder = computed<TierLadder>(() => {
  const raw = (settingsStore.get('agents.delegator.router.ladder') ?? {}) as Partial<TierLadder>
  return Object.fromEntries(
    TIERS.map((t) => [t, Array.isArray(raw[t]) ? [...raw[t]] : []])
  ) as TierLadder
})

function save(next: TierLadder): void {
  void settingsStore.set('agents.delegator.router.ladder', next)
}

function add(tier: Tier, id: string): void {
  save({ ...ladder.value, [tier]: [...ladder.value[tier], id] })
}

function remove(tier: Tier, index: number): void {
  save({ ...ladder.value, [tier]: ladder.value[tier].filter((_, i) => i !== index) })
}

function move(tier: Tier, index: number, delta: -1 | 1): void {
  const ids = [...ladder.value[tier]]
  const [id] = ids.splice(index, 1)
  ids.splice(index + delta, 0, id)
  save({ ...ladder.value, [tier]: ids })
}

// ── Row status (runnable + capabilities, from main) ───────────────────────

const status = ref<LadderStatus | null>(null)
const statusLoading = ref(false)

async function loadStatus(): Promise<void> {
  statusLoading.value = true
  try {
    // Plain clone: IPC can't carry the store's reactive proxy.
    status.value = await window.api.delegatorLadderStatus(JSON.parse(JSON.stringify(ladder.value)))
  } catch {
    status.value = null
  } finally {
    statusLoading.value = false
  }
}

watch(ladder, () => void loadStatus(), { immediate: true, deep: true })

const statusById = computed(() => new Map(status.value?.entries.map((e) => [e.id, e]) ?? []))

function formatPrice(n: number): string {
  return n < 1 ? n.toFixed(2).replace(/0$/, '') : String(Math.round(n * 100) / 100)
}

function badgesFor(id: string): Array<{ label: string; color: TierColor | 'neutral' | 'error' }> {
  const e = statusById.value.get(id)
  if (!e) return []
  if (!e.runnable) return [{ label: e.reason ?? 'not runnable', color: 'error' }]
  const badges: Array<{ label: string; color: TierColor | 'neutral' | 'error' }> = []
  if (e.tools === false) badges.push({ label: 'no tools', color: 'warning' })
  else if (e.tools) badges.push({ label: 'tools', color: 'neutral' })
  if (e.vision) badges.push({ label: 'vision', color: 'neutral' })
  if (e.contextLength) {
    badges.push({ label: `${Math.round(e.contextLength / 1000)}k ctx`, color: 'neutral' })
  }
  if (e.pricing) {
    badges.push({
      label: `$${formatPrice(e.pricing.promptPerM)} / $${formatPrice(e.pricing.completionPerM)} per M`,
      color: 'neutral'
    })
  }
  return badges
}

// ── Model pickers ─────────────────────────────────────────────────────────

const { agents, isAgentAvailable } = useAgentConfig()

/** Claude CLI aliases: always resolve to the current haiku / sonnet / opus. */
const CLAUDE_ALIASES = ['haiku', 'sonnet', 'opus']

const BRAND_GROUP_LABEL: Record<string, string> = {
  ollama: 'Ollama (installed)',
  claude: 'Claude CLI',
  codex: 'Codex CLI',
  cursor: 'Cursor CLI',
  openrouter: 'OpenRouter',
  'vercel-gateway': 'Vercel AI Gateway',
  antigravity: 'Antigravity'
}

interface PickerItem {
  label: string
  value?: string
  description?: string
  disabled?: boolean
  type?: 'label'
}

/** Every delegate-capable model Kleron knows about, grouped by delegate brand. */
const allCandidates = computed(() => {
  const groups = new Map<string, PickerItem[]>()
  const push = (brand: string, item: PickerItem): void => {
    groups.set(brand, [...(groups.get(brand) ?? []), item])
  }
  for (const alias of CLAUDE_ALIASES) {
    push('claude', { label: `Claude ${alias} (alias)`, value: `claude:${alias}` })
  }
  for (const agent of agents.value) {
    const brand = agent.brand && DELEGATE_BRAND_OF_AGENT[agent.brand]
    if (!brand) continue
    const available = isAgentAvailable(agent)
    push(brand, {
      label: agent.label,
      value: `${brand}:${agent.model}`,
      description: available ? agent.model : `${agent.model} · not installed`,
      disabled: !available
    })
  }
  return groups
})

function pickerItems(tier: Tier): PickerItem[][] {
  const taken = new Set(TIERS.flatMap((t) => ladder.value[t]))
  const out: PickerItem[][] = []
  for (const [brand, items] of allCandidates.value) {
    // `local` only accepts Ollama models (the router's ladder rule).
    if (tier === 'local' && brand !== 'ollama') continue
    const free = items.filter((i) => i.value && !taken.has(i.value))
    if (free.length)
      out.push([{ type: 'label', label: BRAND_GROUP_LABEL[brand] ?? brand }, ...free])
  }
  return out
}

// ── Suggest from catalog ──────────────────────────────────────────────────

const suggesting = ref(false)
const pending = ref<TierLadder | null>(null)
const confirmOpen = ref(false)

async function suggest(): Promise<void> {
  suggesting.value = true
  try {
    const next = await window.api.delegatorSuggestLadder()
    // Never replace a ladder the user built without asking.
    if (TIERS.every((t) => ladder.value[t].length === 0)) {
      save(next)
    } else {
      pending.value = next
      confirmOpen.value = true
    }
  } finally {
    suggesting.value = false
  }
}

function applyPending(): void {
  if (pending.value) save(pending.value)
  pending.value = null
  confirmOpen.value = false
}

// ── Policy table (read-only, code-owned) ──────────────────────────────────

type PolicyRow = { taskClass: TaskClass } & Record<`c${1 | 2 | 3 | 4 | 5}`, Tier>

const policyRows = computed<PolicyRow[]>(() =>
  TASK_CLASSES.map((taskClass) => {
    const tiers = ROUTING_POLICY[taskClass]
    return { taskClass, c1: tiers[0], c2: tiers[1], c3: tiers[2], c4: tiers[3], c5: tiers[4] }
  })
)

const policyColumns: TableColumn<PolicyRow>[] = [
  { accessorKey: 'taskClass', header: 'Task class' },
  ...([1, 2, 3, 4, 5] as const).map((n) => ({ accessorKey: `c${n}` as const, header: String(n) }))
]
</script>
