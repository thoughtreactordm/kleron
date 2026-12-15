<template>
  <SettingsSection section="delegation">
    <div
      v-show="
        anyVis(
          'agents.delegator.enabled',
          'agents.delegator.defaultDelegate',
          'agents.delegator.assertiveness',
          'agents.delegator.playbookWikiDoc',
          'agents.delegator.allowBash',
          'agents.delegator.commandAllowlist',
          'agents.delegator.timeoutMinutes',
          'agents.delegator.idleTimeoutSeconds',
          'agents.delegator.maxIterations',
          'agents.delegator.onStop',
          'agents.delegator.router.sessionBudgetUsd',
          'agents.delegator.router.dailyBudgetUsd',
          'agents.delegator.router.exposePreviewTool'
        )
      "
      class="space-y-6"
    >
      <UFormField
        v-show="vis('agents.delegator.enabled')"
        :label="label('agents.delegator.enabled')"
        :description="desc('agents.delegator.enabled')"
      >
        <template #hint>
          <SettingTierBadge setting-key="agents.delegator.enabled" />
        </template>
        <USwitch v-model="delegatorEnabled" />
      </UFormField>
      <UFormField
        v-show="vis('agents.delegator.defaultDelegate')"
        :label="label('agents.delegator.defaultDelegate')"
        :description="desc('agents.delegator.defaultDelegate')"
      >
        <USelectMenu
          v-model="delegatorDefaultDelegate"
          :items="delegateModelItems"
          value-key="value"
          :filter-fields="['label', 'description', 'value']"
          :search-input="{ placeholder: 'Search delegate models…' }"
          :ui="{ content: 'min-w-80', viewport: 'max-h-60' }"
          :disabled="!delegatorEnabled"
          class="w-64"
        />
      </UFormField>
      <UFormField
        v-show="vis('agents.delegator.assertiveness')"
        :label="label('agents.delegator.assertiveness')"
        :description="desc('agents.delegator.assertiveness')"
      >
        <USelect
          v-model="delegatorAssertiveness"
          :items="assertivenessItems"
          value-key="value"
          :disabled="!delegatorEnabled"
          class="w-64"
        />
      </UFormField>
      <UFormField
        v-show="vis('agents.delegator.playbookWikiDoc')"
        :label="label('agents.delegator.playbookWikiDoc')"
        :description="desc('agents.delegator.playbookWikiDoc')"
      >
        <USelectMenu
          v-model="delegatorPlaybookWikiDoc"
          :items="playbookWikiItems"
          value-key="value"
          :filter-fields="['label', 'description', 'value']"
          :search-input="{ placeholder: 'Search wiki articles…' }"
          create-item
          :ui="{ content: 'min-w-80', viewport: 'max-h-60' }"
          :disabled="!delegatorEnabled"
          class="w-64"
          @create="onCreatePlaybookWikiDoc"
        />
      </UFormField>
      <UFormField
        v-show="vis('agents.delegator.allowBash')"
        :label="label('agents.delegator.allowBash')"
        :description="desc('agents.delegator.allowBash')"
      >
        <USwitch
          v-model="delegatorAllowBash"
          :disabled="!delegatorEnabled"
        />
      </UFormField>
      <UFormField
        v-show="vis('agents.delegator.commandAllowlist')"
        :label="label('agents.delegator.commandAllowlist')"
        :description="desc('agents.delegator.commandAllowlist')"
      >
        <div class="flex flex-col gap-2">
          <UInputTags
            v-model="delegatorCommandAllowlist"
            placeholder="npm run lint"
            icon="i-lucide-terminal"
            add-on-blur
            :disabled="!delegatorEnabled || !delegatorAllowBash"
            class="w-full"
          />
          <div>
            <UButton
              variant="ghost"
              size="xs"
              icon="i-lucide-rotate-ccw"
              :disabled="!delegatorEnabled || !delegatorAllowBash || commandAllowlistIsDefault"
              @click="resetCommandAllowlist"
            >
              Reset to defaults
            </UButton>
          </div>
        </div>
      </UFormField>
      <UFormField
        v-show="vis('agents.delegator.timeoutMinutes')"
        :label="label('agents.delegator.timeoutMinutes')"
        :description="desc('agents.delegator.timeoutMinutes')"
      >
        <UInput
          :model-value="delegatorTimeoutMinutes"
          type="number"
          :min="1"
          :max="240"
          :step="5"
          :disabled="!delegatorEnabled"
          class="w-32"
          @update:model-value="setDelegatorTimeoutMinutes($event)"
        />
      </UFormField>
      <UFormField
        v-show="vis('agents.delegator.idleTimeoutSeconds')"
        :label="label('agents.delegator.idleTimeoutSeconds')"
        :description="desc('agents.delegator.idleTimeoutSeconds')"
      >
        <UInput
          :model-value="delegatorIdleTimeoutSeconds"
          type="number"
          :min="0"
          :max="3600"
          :step="30"
          :disabled="!delegatorEnabled"
          class="w-32"
          @update:model-value="setDelegatorIdleTimeoutSeconds($event)"
        />
      </UFormField>
      <UFormField
        v-show="vis('agents.delegator.maxIterations')"
        :label="label('agents.delegator.maxIterations')"
        :description="desc('agents.delegator.maxIterations')"
      >
        <UInput
          :model-value="delegatorMaxIterations"
          type="number"
          :min="1"
          :max="50"
          :step="1"
          :disabled="!delegatorEnabled"
          class="w-32"
          @update:model-value="setDelegatorMaxIterations($event)"
        />
      </UFormField>
      <UFormField
        v-show="vis('agents.delegator.onStop')"
        :label="label('agents.delegator.onStop')"
        :description="desc('agents.delegator.onStop')"
      >
        <USelect
          v-model="delegatorOnStop"
          :items="onStopItems"
          value-key="value"
          :disabled="!delegatorEnabled"
          class="w-64"
        />
      </UFormField>
      <!-- Budgets and the route preview belong to the Delegator, not one profile (RS2). -->
      <UFormField
        v-show="vis('agents.delegator.router.sessionBudgetUsd')"
        :label="label('agents.delegator.router.sessionBudgetUsd')"
        :description="desc('agents.delegator.router.sessionBudgetUsd')"
      >
        <UInput
          v-model.number="sessionBudgetUsd"
          type="number"
          :min="0"
          :step="0.5"
          :disabled="!delegatorEnabled"
          class="w-32"
        />
      </UFormField>
      <UFormField
        v-show="vis('agents.delegator.router.dailyBudgetUsd')"
        :label="label('agents.delegator.router.dailyBudgetUsd')"
        :description="desc('agents.delegator.router.dailyBudgetUsd')"
      >
        <UInput
          v-model.number="dailyBudgetUsd"
          type="number"
          :min="0"
          :step="0.5"
          :disabled="!delegatorEnabled"
          class="w-32"
        />
      </UFormField>
      <UFormField
        v-show="vis('agents.delegator.router.exposePreviewTool')"
        :label="label('agents.delegator.router.exposePreviewTool')"
        :description="desc('agents.delegator.router.exposePreviewTool')"
      >
        <USwitch
          v-model="exposePreviewTool"
          :disabled="!delegatorEnabled"
        />
      </UFormField>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useSettingsFields, settingModel } from '@renderer/composables/useSettingsFields'
import { useWikiIndex } from '@renderer/composables/useWikiIndex'
import type { DelegateStopPolicy, DelegatorAssertiveness } from '@shared/settings/types'
import {
  DEFAULT_DELEGATE_COMMAND_ALLOWLIST,
  normalizeCommandAllowlist
} from '@shared/delegate/commandAllowlist'
import SettingsSection from './SettingsSection.vue'
import SettingTierBadge from './SettingTierBadge.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label, desc } = useSettingsFields(props)

const settingsStore = useSettingsStore()

// ── Delegator ─────────────────────────────────────────────────────────────────

const delegatorEnabled = settingModel('agents.delegator.enabled')

// Reka UI's Select reserves the empty string for the cleared/placeholder state,
// so the "none" choice needs a non-empty sentinel mapped to '' on the way in/out.
const DELEGATE_NONE = '__none__'
const delegatorDefaultDelegate = computed({
  get: () => (settingsStore.get('agents.delegator.defaultDelegate') as string) || DELEGATE_NONE,
  set: (v: string) =>
    settingsStore.set('agents.delegator.defaultDelegate', v === DELEGATE_NONE ? '' : v)
})

const delegatorAssertiveness = settingModel('agents.delegator.assertiveness')

// Same Reka UI empty-string sentinel pattern as `delegatorDefaultDelegate`:
// store '' when None is chosen, and normalize custom entries on `@create`.
const PLAYBOOK_NONE = '__none__'
const delegatorPlaybookWikiDoc = computed({
  get: () =>
    ((settingsStore.get('agents.delegator.playbookWikiDoc') as string) || '').trim() ||
    PLAYBOOK_NONE,
  set: (v: string) =>
    settingsStore.set('agents.delegator.playbookWikiDoc', v === PLAYBOOK_NONE ? '' : v.trim())
})
function onCreatePlaybookWikiDoc(raw: string): void {
  const cleaned = raw.trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\.md$/i, '')
  if (!cleaned) return
  settingsStore.set('agents.delegator.playbookWikiDoc', cleaned)
}

const wikiIndex = useWikiIndex()
const playbookWikiItems = computed(() => {
  const docs = wikiIndex.entries.value
    .filter((e) => e.kind === 'wiki')
    .slice()
    .sort((a, b) => (a.title || a.name).localeCompare(b.title || b.name))
  const items: Array<{
    type?: 'label'
    label: string
    description?: string
    icon?: string
    value?: string
  }> = [
    {
      label: 'None',
      description: 'Do not point orchestrators at a wiki playbook',
      icon: 'i-lucide-circle-off',
      value: PLAYBOOK_NONE
    }
  ]
  const current = ((settingsStore.get('agents.delegator.playbookWikiDoc') as string) || '').trim()
  if (current && !docs.some((d) => d.name === current)) {
    items.push({
      label: current,
      description: 'Not in this project’s wiki',
      icon: 'i-lucide-file-question',
      value: current
    })
  }
  if (docs.length > 0) {
    items.push({ type: 'label', label: 'Project Wiki' })
    for (const doc of docs) {
      items.push({
        label: doc.title || doc.name,
        description: doc.title && doc.title !== doc.name ? doc.name : undefined,
        icon: 'i-lucide-book-open',
        value: doc.name
      })
    }
  }
  return items
})

const delegatorAllowBash = settingModel('agents.delegator.allowBash')

// The stored list is normalized on the way out (trim, dedupe, drop empties) so
// what the tag editor shows is exactly what `commandPolicy` will match on.
const delegatorCommandAllowlist = computed({
  get: () =>
    normalizeCommandAllowlist(settingsStore.get('agents.delegator.commandAllowlist')) ?? [
      ...DEFAULT_DELEGATE_COMMAND_ALLOWLIST
    ],
  set: (v: string[]) =>
    settingsStore.set('agents.delegator.commandAllowlist', normalizeCommandAllowlist(v) ?? [])
})
const commandAllowlistIsDefault = computed(
  () =>
    delegatorCommandAllowlist.value.length === DEFAULT_DELEGATE_COMMAND_ALLOWLIST.length &&
    delegatorCommandAllowlist.value.every(
      (entry, i) => entry === DEFAULT_DELEGATE_COMMAND_ALLOWLIST[i]
    )
)
function resetCommandAllowlist(): void {
  delegatorCommandAllowlist.value = [...DEFAULT_DELEGATE_COMMAND_ALLOWLIST]
}

const delegatorTimeoutMinutes = computed(
  () => settingsStore.get('agents.delegator.timeoutMinutes') as number
)
function setDelegatorTimeoutMinutes(value: string | number): void {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return
  settingsStore.set('agents.delegator.timeoutMinutes', Math.min(240, Math.max(1, n)))
}

const delegatorIdleTimeoutSeconds = computed(
  () => settingsStore.get('agents.delegator.idleTimeoutSeconds') as number
)
function setDelegatorIdleTimeoutSeconds(value: string | number): void {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return
  settingsStore.set('agents.delegator.idleTimeoutSeconds', Math.min(3600, Math.max(0, n)))
}

const delegatorMaxIterations = computed(
  () => settingsStore.get('agents.delegator.maxIterations') as number
)
function setDelegatorMaxIterations(value: string | number): void {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return
  settingsStore.set('agents.delegator.maxIterations', Math.min(50, Math.max(1, n)))
}

const assertivenessItems: { label: string; value: DelegatorAssertiveness }[] = [
  { label: 'Suggest — expose tools, no push', value: 'suggest' },
  { label: 'Encourage — soft "prefer delegating"', value: 'encourage' },
  { label: 'Insist — imperative "you MUST delegate"', value: 'insist' },
  { label: 'Force — imperative + disable native subagents', value: 'force' }
]

const delegatorOnStop = settingModel('agents.delegator.onStop')
const sessionBudgetUsd = settingModel('agents.delegator.router.sessionBudgetUsd')
const dailyBudgetUsd = settingModel('agents.delegator.router.dailyBudgetUsd')
const exposePreviewTool = settingModel('agents.delegator.router.exposePreviewTool')

const onStopItems: { label: string; value: DelegateStopPolicy }[] = [
  { label: 'Cancel all — running and queued', value: 'cancel-all' },
  { label: 'Cancel queued — let running jobs finish', value: 'cancel-queued' },
  { label: 'Keep — leave delegates running', value: 'keep' }
]

// Delegate-model options: Ollama (installed) + Claude tiers from the agent
// catalog — the only brands with a runner today (design Q1). Value is the
// brand-qualified delegate id (`<brand>:<model>`) resolveDelegateModel expects.
const { agents, isAgentAvailable } = useAgentConfig()
const DELEGATE_BRAND_LABELS: Record<string, string> = { ollama: 'Ollama', claude: 'Claude' }
const delegateModelItems = computed(() => {
  const byBrand = new Map<string, typeof agents.value>()
  for (const a of agents.value) {
    if (a.brand !== 'ollama' && a.brand !== 'claude') continue
    const list = byBrand.get(a.brand) ?? []
    list.push(a)
    byBrand.set(a.brand, list)
  }
  const items: Array<{
    type?: 'label'
    label: string
    description?: string
    icon?: string
    value?: string
    disabled?: boolean
  }> = [
    {
      label: 'None',
      description: 'Require a per-call model or smart routing',
      icon: 'i-lucide-circle-off',
      value: DELEGATE_NONE
    }
  ]
  for (const [brand, list] of byBrand) {
    items.push({ type: 'label', label: DELEGATE_BRAND_LABELS[brand] ?? brand })
    for (const a of list) {
      const available = isAgentAvailable(a)
      const meta: string[] = a.model ? [a.model] : []
      if (a.supportsVision) meta.push('vision')
      if (!available) meta.push('not installed')
      items.push({
        label: a.label,
        description: meta.join(' · '),
        icon: a.icon,
        value: `${a.brand}:${a.model}`,
        disabled: !available
      })
    }
  }
  return items
})
</script>
