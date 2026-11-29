<template>
  <SettingsSection section="routing">
    <UAlert
      v-if="!delegatorEnabled"
      class="mb-6"
      color="warning"
      variant="subtle"
      icon="i-lucide-triangle-alert"
      title="The Delegator is off"
      description="Smart routing picks models for kleron_delegate calls, so it does nothing until the Delegator is on."
      :actions="[
        {
          label: 'Open Delegation',
          color: 'warning',
          variant: 'outline',
          onClick: () => settingsNavigation.requestSection('delegation')
        }
      ]"
    />

    <div class="space-y-6">
      <UFormField
        v-show="vis('agents.delegator.router.enabled')"
        :label="label('agents.delegator.router.enabled')"
        description="When an agent calls kleron_delegate without a model, profile the task and pick a delegate from a routing profile's tier ladder — local for simple read-and-digest work, stronger tiers for code and reasoning. An explicit model is never rerouted."
      >
        <USwitch
          v-model="routerEnabled"
          :disabled="!delegatorEnabled"
        />
      </UFormField>
      <UFormField
        v-show="vis('agents.delegator.router.activeProfile')"
        :label="label('agents.delegator.router.activeProfile')"
        description="The profile a kleron_delegate call routes through when it doesn't name one. Agents see every profile's description and can pass `profile` to pick another."
      >
        <USelect
          v-model="activeProfile"
          :items="profileItems"
          value-key="value"
          :disabled="!active"
          class="w-64"
        />
      </UFormField>
    </div>

    <div
      v-show="vis('agents.delegator.router.profiles')"
      :class="{ 'opacity-40 pointer-events-none': !active }"
      class="mt-8 space-y-3"
    >
      <p class="type-section-label text-muted">Profiles</p>
      <p class="text-sm text-muted">
        Each profile is a tier ladder and the knobs that tune it, e.g. an "Offline" profile with
        only local models, or a "Quality" profile that starts higher up.
      </p>

      <UTabs
        v-model="selectedId"
        :items="profileTabs"
        :content="false"
        variant="link"
        size="sm"
      >
        <template #list-trailing>
          <div class="ms-auto flex gap-1">
            <UButton
              icon="i-lucide-plus"
              label="New"
              size="xs"
              color="neutral"
              variant="ghost"
              @click="createProfile()"
            />
            <UButton
              icon="i-lucide-copy"
              label="Duplicate"
              size="xs"
              color="neutral"
              variant="ghost"
              @click="createProfile(current.profile)"
            />
          </div>
        </template>
      </UTabs>

      <UCard :ui="{ body: 'space-y-6' }">
        <div class="flex items-start gap-4">
          <UFormField
            label="Name"
            :error="nameError"
            class="flex-1"
          >
            <UInput
              :model-value="current.profile.name"
              class="w-full"
              @update:model-value="(v) => update({ name: String(v) })"
            />
          </UFormField>
          <UButton
            icon="i-lucide-trash-2"
            label="Delete"
            size="sm"
            color="error"
            variant="ghost"
            class="mt-6"
            :disabled="profiles.length === 1"
            @click="deleteOpen = true"
          />
        </div>
        <UFormField
          label="Description"
          description="Tell agents when to pick this profile. Agents only see descriptions when there is more than one profile."
        >
          <UTextarea
            :model-value="current.profile.description"
            :rows="2"
            autoresize
            placeholder="e.g. Private code: local models only, nothing leaves the machine."
            class="w-full"
            @update:model-value="(v) => update({ description: String(v) })"
          />
        </UFormField>

        <UFormField
          label="Confidence Threshold"
          :description="`When the task profile is less sure than this (${current.profile.confidenceThreshold.toFixed(2)}), the router moves the task up one tier to be safe.`"
        >
          <USlider
            :model-value="current.profile.confidenceThreshold"
            :min="0"
            :max="1"
            :step="0.05"
            class="w-64"
            @update:model-value="(v) => update({ confidenceThreshold: Number(v) })"
          />
        </UFormField>
        <UFormField
          label="Prefer Local Models"
          description="Send local- or cheap-tier tasks to a local (Ollama) model whenever one in the ladder can take them."
        >
          <USwitch
            :model-value="current.profile.preferLocal"
            @update:model-value="(v) => update({ preferLocal: v })"
          />
        </UFormField>
        <UFormField
          label="Peer Cap"
          description="Keep auto-routed delegates at least one tier below the calling agent, so a Sonnet orchestrator never auto-delegates to another Sonnet-class model. A maxTier hint on the call lifts it."
        >
          <USwitch
            :model-value="current.profile.peerCap"
            @update:model-value="(v) => update({ peerCap: v })"
          />
        </UFormField>
        <UFormField
          label="Escalate on Failure"
          description="When an auto-routed delegate fails or times out, rerun it once on the next model up the ladder before reporting the failure."
        >
          <USwitch
            :model-value="current.profile.escalateOnFailure"
            @update:model-value="(v) => update({ escalateOnFailure: v })"
          />
        </UFormField>
        <UFormField
          label="Local Models for Familiar Runs"
          description="Let a Familiar directive that routes through this profile run on a local-tier model. Off, its runs skip the local tier, since a small local model rarely holds a whole agent run."
        >
          <USwitch
            :model-value="current.profile.familiarLocal"
            @update:model-value="(v) => update({ familiarLocal: v })"
          />
        </UFormField>
        <UFormField
          label="Delegate Floor"
          description="The cheapest tier a delegate routed through this profile may use. A Familiar directive on this profile is held to it too. Above Local, a call never falls back to a default delegate below it."
        >
          <USelect
            :model-value="current.profile.minTier"
            :items="floorItems"
            value-key="value"
            class="w-48"
            @update:model-value="(v) => update({ minTier: v as Tier })"
          />
        </UFormField>

        <div class="space-y-3">
          <div class="flex items-start justify-between gap-4">
            <div>
              <p class="text-sm font-medium text-highlighted">Tier Ladder</p>
              <p class="text-sm text-muted">
                Ordered models per tier. The router takes the first runnable model that can do the
                task, and escalates up the ladder on failure.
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
      </UCard>
    </div>

    <div
      v-show="
        anyVis(
          'agents.delegator.router.sessionBudgetUsd',
          'agents.delegator.router.dailyBudgetUsd',
          'agents.delegator.router.exposePreviewTool'
        )
      "
      class="mt-8 space-y-6"
    >
      <p class="type-section-label text-muted">All Profiles</p>
      <UFormField
        v-show="vis('agents.delegator.router.sessionBudgetUsd')"
        :label="label('agents.delegator.router.sessionBudgetUsd')"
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
        :label="label('agents.delegator.router.dailyBudgetUsd')"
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
        :label="label('agents.delegator.router.exposePreviewTool')"
        description="Give agents the kleron_delegate_route tool, which shows the model the router would pick for a task without running it. For debugging a ladder. Applies to new agent sessions."
      >
        <USwitch
          v-model="exposePreviewTool"
          :disabled="!active"
        />
      </UFormField>
    </div>

    <div
      v-show="vis('agents.delegator.router.enabled')"
      class="mt-8 space-y-2"
    >
      <p class="text-sm font-medium text-highlighted">Routing Policy</p>
      <p class="text-sm text-muted">
        Task class × complexity (1 = trivial, 5 = expert) → starting tier, before the confidence
        bump, the tier limits and prefer-local. Shared by every profile. Read-only.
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
        when a model at that tier or above can run — small local models miss results when they
        search the repo themselves.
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
      :title="`Replace the ${current.profile.name} ladder?`"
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

    <UModal
      v-model:open="deleteOpen"
      :title="`Delete the ${current.profile.name} profile?`"
      description="Its ladder and settings are removed. Agents that name it get an error listing the remaining profiles."
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton
            label="Cancel"
            color="neutral"
            variant="ghost"
            @click="deleteOpen = false"
          />
          <UButton
            label="Delete"
            color="error"
            @click="deleteCurrent"
          />
        </div>
      </template>
    </UModal>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed, ref, watch, type WritableComputedRef } from 'vue'
import type { TableColumn } from '@nuxt/ui'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'
import type { SettingsSchema } from '@shared/settings/types'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { TIER_COLOR, TIER_LABEL, type TierColor } from '@renderer/utils/delegateTier'
import {
  CLASS_FLOOR,
  DELEGATE_BRAND_OF_AGENT,
  ROUTING_POLICY,
  TASK_CLASSES,
  TIERS,
  listRoutingProfiles,
  newRoutingProfile,
  type LadderStatus,
  type RoutingProfile,
  type RoutingProfiles,
  type TaskClass,
  type Tier,
  type TierLadder
} from '@shared/delegate/route'
import SettingsSection from './SettingsSection.vue'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label } = useSettingsFields(props)

const settingsStore = useSettingsStore()
const settingsNavigation = useSettingsNavigationStore()

function setting<K extends keyof SettingsSchema>(key: K): WritableComputedRef<SettingsSchema[K]> {
  return computed({
    get: () => settingsStore.get(key),
    set: (v) => void settingsStore.set(key, v)
  })
}

const delegatorEnabled = computed(() => settingsStore.get('agents.delegator.enabled') === true)
const routerEnabled = setting('agents.delegator.router.enabled')
const sessionBudgetUsd = setting('agents.delegator.router.sessionBudgetUsd')
const dailyBudgetUsd = setting('agents.delegator.router.dailyBudgetUsd')
const exposePreviewTool = setting('agents.delegator.router.exposePreviewTool')

const active = computed(() => delegatorEnabled.value && routerEnabled.value)

const TIER_HINT: Record<Tier, string> = {
  local: 'Ollama only — free, private, small tasks',
  cheap: 'Fast, low-cost models',
  standard: 'Capable models for code and review',
  strong: 'Frontier models for the hardest work'
}

// ── Profiles ──────────────────────────────────────────────────────────────

/** Stored profiles, normalized (hand-edited JSON may omit fields). Never empty. */
const profiles = computed(() =>
  listRoutingProfiles(settingsStore.get('agents.delegator.router.profiles'))
)

/** The default profile's id, falling back to the first when the stored one is stale. */
const activeProfile = computed({
  get: () => {
    const id = settingsStore.get('agents.delegator.router.activeProfile')
    return profiles.value.some((e) => e.id === id) ? id : profiles.value[0].id
  },
  set: (id: string) => void settingsStore.set('agents.delegator.router.activeProfile', id)
})

const profileItems = computed(() =>
  profiles.value.map((e) => ({ label: e.profile.name, value: e.id }))
)

const floorItems = TIERS.map((t) => ({
  label: t === 'local' ? 'Local (no floor)' : TIER_LABEL[t],
  value: t
}))

const profileTabs = computed(() =>
  profiles.value.map((e) => ({
    label: e.profile.name,
    value: e.id,
    ...(e.id === activeProfile.value && { badge: { label: 'Default', variant: 'subtle' as const } })
  }))
)

/** The profile open in the editor (not necessarily the default). */
const selectedId = ref(activeProfile.value)
const current = computed(
  () => profiles.value.find((e) => e.id === selectedId.value) ?? profiles.value[0]
)

function saveProfiles(list: Array<{ id: string; profile: RoutingProfile }>): void {
  const next: RoutingProfiles = Object.fromEntries(list.map((e) => [e.id, e.profile]))
  // Plain clone: the store's values are reactive proxies.
  void settingsStore.set('agents.delegator.router.profiles', JSON.parse(JSON.stringify(next)))
}

function update(patch: Partial<RoutingProfile>): void {
  const id = current.value.id
  saveProfiles(
    profiles.value.map((e) => (e.id === id ? { id, profile: { ...e.profile, ...patch } } : e))
  )
}

const nameError = computed(() => {
  const name = current.value.profile.name.trim().toLowerCase()
  if (!name) return 'A profile needs a name.'
  const clash = profiles.value.some(
    (e) => e.id !== current.value.id && e.profile.name.trim().toLowerCase() === name
  )
  return clash ? 'Another profile has this name, so agents cannot pick this one by name.' : false
})

/** A new profile: blank, or a copy of `from`. Opens it in the editor. */
function createProfile(from?: RoutingProfile): void {
  const taken = new Set(profiles.value.map((e) => e.profile.name.toLowerCase()))
  const base = from ? `${from.name} copy` : 'New profile'
  let name = base
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`
  const profile: RoutingProfile = from
    ? { ...(JSON.parse(JSON.stringify(from)) as RoutingProfile), name }
    : newRoutingProfile(name)
  const id = `profile-${Date.now().toString(36)}`
  saveProfiles([...profiles.value, { id, profile }])
  selectedId.value = id
}

const deleteOpen = ref(false)

function deleteCurrent(): void {
  const id = current.value.id
  const rest = profiles.value.filter((e) => e.id !== id)
  if (!rest.length) return
  if (activeProfile.value === id) activeProfile.value = rest[0].id
  saveProfiles(rest)
  selectedId.value = activeProfile.value
  deleteOpen.value = false
}

// ── Ladder (of the profile being edited) ──────────────────────────────────

const ladder = computed<TierLadder>(() => current.value.profile.ladder)

function saveLadder(next: TierLadder): void {
  update({ ladder: next })
}

function add(tier: Tier, id: string): void {
  saveLadder({ ...ladder.value, [tier]: [...ladder.value[tier], id] })
}

function remove(tier: Tier, index: number): void {
  saveLadder({ ...ladder.value, [tier]: ladder.value[tier].filter((_, i) => i !== index) })
}

function move(tier: Tier, index: number, delta: -1 | 1): void {
  const ids = [...ladder.value[tier]]
  const [id] = ids.splice(index, 1)
  ids.splice(index + delta, 0, id)
  saveLadder({ ...ladder.value, [tier]: ids })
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
  antigravity: 'Gemini (API key)'
}

interface PickerItem {
  label: string
  value?: string
  description?: string
  disabled?: boolean
  type?: 'label'
}

/**
 * Gemini models the API key or Vertex session lists (WS40-3). Not from the chat
 * agents: the Antigravity chat may be on a subscription, which delegates never use.
 */
const geminiModels = ref<Array<{ id: string; label?: string }>>([])

async function loadGeminiModels(): Promise<void> {
  try {
    geminiModels.value = await window.api.delegatorGeminiModels()
  } catch {
    // The row badges already say why a Gemini id can't run; the picker just offers none.
    geminiModels.value = []
  }
}

watch(
  () => settingsStore.get('antigravity.apiAuth'),
  () => void loadGeminiModels(),
  { immediate: true }
)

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
  for (const m of geminiModels.value) {
    push('antigravity', {
      label: m.label ?? m.id,
      value: m.id,
      description: m.id.slice(m.id.indexOf(':') + 1)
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
      saveLadder(next)
    } else {
      pending.value = next
      confirmOpen.value = true
    }
  } catch (error) {
    notifyError({ title: "Couldn't suggest a ladder from the catalog", error })
  } finally {
    suggesting.value = false
  }
}

function applyPending(): void {
  if (pending.value) saveLadder(pending.value)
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
