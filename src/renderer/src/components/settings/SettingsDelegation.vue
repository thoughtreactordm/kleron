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
        <SettingControl
          setting-key="agents.delegator.assertiveness"
          :items="assertivenessItems"
          :disabled="!delegatorEnabled"
          width-class="w-64"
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
            icon="i-tabler-terminal-2"
            add-on-blur
            :disabled="!delegatorEnabled || !delegatorAllowBash"
            class="w-full"
          />
          <div>
            <UButton
              variant="ghost"
              size="xs"
              icon="i-tabler-rotate"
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
        <SettingControl
          setting-key="agents.delegator.timeoutMinutes"
          :disabled="!delegatorEnabled"
        />
      </UFormField>
      <UFormField
        v-show="vis('agents.delegator.idleTimeoutSeconds')"
        :label="label('agents.delegator.idleTimeoutSeconds')"
        :description="desc('agents.delegator.idleTimeoutSeconds')"
      >
        <SettingControl
          setting-key="agents.delegator.idleTimeoutSeconds"
          :disabled="!delegatorEnabled"
          :format-value="(v) => (v === 0 ? 'Off' : `${v}s`)"
        />
      </UFormField>
      <UFormField
        v-show="vis('agents.delegator.maxIterations')"
        :label="label('agents.delegator.maxIterations')"
        :description="desc('agents.delegator.maxIterations')"
      >
        <SettingControl
          setting-key="agents.delegator.maxIterations"
          :disabled="!delegatorEnabled"
        />
      </UFormField>
      <UFormField
        v-show="vis('agents.delegator.onStop')"
        :label="label('agents.delegator.onStop')"
        :description="desc('agents.delegator.onStop')"
      >
        <SettingControl
          setting-key="agents.delegator.onStop"
          :items="onStopItems"
          :disabled="!delegatorEnabled"
          width-class="w-64"
        />
      </UFormField>
      <!-- Budgets and the route preview belong to the Delegator, not one profile. -->
      <UFormField
        v-show="vis('agents.delegator.router.sessionBudgetUsd')"
        :label="label('agents.delegator.router.sessionBudgetUsd')"
        :description="desc('agents.delegator.router.sessionBudgetUsd')"
      >
        <SettingControl
          setting-key="agents.delegator.router.sessionBudgetUsd"
          :disabled="!delegatorEnabled"
          width-class="w-32"
        />
      </UFormField>
      <UFormField
        v-show="vis('agents.delegator.router.dailyBudgetUsd')"
        :label="label('agents.delegator.router.dailyBudgetUsd')"
        :description="desc('agents.delegator.router.dailyBudgetUsd')"
      >
        <SettingControl
          setting-key="agents.delegator.router.dailyBudgetUsd"
          :disabled="!delegatorEnabled"
          width-class="w-32"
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
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import { useSettingsFields, settingModel } from '@renderer/composables/useSettingsFields'
import { useWikiIndex } from '@renderer/composables/useWikiIndex'
import type { DelegateStopPolicy, DelegatorAssertiveness } from '@shared/settings/types'
import {
  DEFAULT_DELEGATE_COMMAND_ALLOWLIST,
  normalizeCommandAllowlist
} from '@shared/delegate/commandAllowlist'
import { DELEGATE_BRAND_OF_AGENT } from '@shared/delegate/route'
import { agentBrandLabel } from '@shared/agentBrands'
import type { AgentBrand } from '@shared/adapters/types'
import SettingsSection from './SettingsSection.vue'
import SettingControl from './SettingControl.vue'
import SettingTierBadge from './SettingTierBadge.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label, desc } = useSettingsFields(props)

const settingsStore = useSettingsStore()

const delegatorEnabled = settingModel('agents.delegator.enabled')

// Reka UI's Select reserves the empty string for the cleared/placeholder state,
// so the "none" choice needs a non-empty sentinel mapped to '' on the way in/out.
const DELEGATE_NONE = '__none__'
const delegatorDefaultDelegate = computed({
  get: () => (settingsStore.get('agents.delegator.defaultDelegate') as string) || DELEGATE_NONE,
  set: (v: string) =>
    settingsStore.set('agents.delegator.defaultDelegate', v === DELEGATE_NONE ? '' : v)
})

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
      icon: 'i-tabler-circle-off',
      value: PLAYBOOK_NONE
    }
  ]
  const current = ((settingsStore.get('agents.delegator.playbookWikiDoc') as string) || '').trim()
  if (current && !docs.some((d) => d.name === current)) {
    items.push({
      label: current,
      description: 'Not in this project’s wiki',
      icon: 'i-tabler-file-unknown',
      value: current
    })
  }
  if (docs.length > 0) {
    items.push({ type: 'label', label: 'Project Wiki' })
    for (const doc of docs) {
      items.push({
        label: doc.title || doc.name,
        description: doc.title && doc.title !== doc.name ? doc.name : undefined,
        icon: 'i-tabler-book',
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

const assertivenessItems: { label: string; value: DelegatorAssertiveness }[] = [
  { label: 'Suggest — expose tools, no push', value: 'suggest' },
  { label: 'Encourage — soft "prefer delegating"', value: 'encourage' },
  { label: 'Insist — imperative "you MUST delegate"', value: 'insist' },
  { label: 'Force — imperative + disable native subagents', value: 'force' }
]

const exposePreviewTool = settingModel('agents.delegator.router.exposePreviewTool')

const onStopItems: { label: string; value: DelegateStopPolicy }[] = [
  { label: 'Cancel all — running and queued', value: 'cancel-all' },
  { label: 'Cancel queued — let running jobs finish', value: 'cancel-queued' },
  { label: 'Keep — leave delegates running', value: 'keep' }
]

// Delegate-model options: every agent in the catalog whose brand can run as a delegate. Value is
// the brand-qualified delegate id (`<brand>:<model>`) resolveDelegateModel expects.
const { agents, isAgentAvailable } = useAgentConfig()
useOllamaModels().ensureModelsLoaded()
const delegateModelItems = computed(() => {
  const byBrand = new Map<AgentBrand, typeof agents.value>()
  for (const a of agents.value) {
    if (!a.model || !a.brand || !DELEGATE_BRAND_OF_AGENT[a.brand]) continue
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
      icon: 'i-tabler-circle-off',
      value: DELEGATE_NONE
    }
  ]
  for (const [brand, list] of byBrand) {
    items.push({ type: 'label', label: agentBrandLabel(brand) })
    for (const a of list) {
      const available = isAgentAvailable(a)
      const meta = [a.model]
      if (a.supportsVision) meta.push('vision')
      if (!available) meta.push('not installed')
      items.push({
        label: a.label,
        description: meta.join(' · '),
        icon: a.icon,
        value: `${DELEGATE_BRAND_OF_AGENT[brand]}:${a.model}`,
        disabled: !available
      })
    }
  }
  return items
})
</script>
