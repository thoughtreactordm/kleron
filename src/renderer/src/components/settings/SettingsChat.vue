<template>
  <SettingsSection section="chat">
    <div
      v-show="
        anyVis(
          'chat.lastComposerSelection',
          'chat.defaultModel',
          'chat.defaultCwd',
          'chat.permissionMode',
          'chat.freshMode',
          'chat.autoTitleRemote',
          'chat.hud.providerUsage',
          'chat.hud.bottomBarUsage'
        )
      "
    >
      <p class="type-section-label text-muted mb-4">New Conversations</p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('chat.lastComposerSelection')"
          :label="label('chat.lastComposerSelection')"
          :description="desc('chat.lastComposerSelection')"
        >
          <div class="flex flex-wrap items-center gap-2">
            <AgentSelector
              :selected-id="lastComposerAgentId"
              block
              variant="outline"
              class="w-64"
              @select="lastComposerAgentId = $event"
            />
            <USelect
              v-model="lastComposerEffort"
              :items="lastComposerEffortItems"
              value-key="value"
              class="w-40"
            />
          </div>
        </UFormField>
        <UFormField
          v-show="vis('chat.defaultModel')"
          :label="label('chat.defaultModel')"
          :description="desc('chat.defaultModel')"
        >
          <AgentSelector
            :selected-id="chatDefaultModel"
            block
            variant="outline"
            class="w-64"
            @select="chatDefaultModel = $event"
          />
        </UFormField>
        <UFormField
          v-show="vis('chat.defaultCwd')"
          :label="label('chat.defaultCwd')"
          :description="desc('chat.defaultCwd')"
        >
          <USelect
            v-model="chatDefaultCwd"
            :items="WORKING_DIR_ITEMS"
            value-key="value"
            class="w-48"
          />
        </UFormField>
        <UFormField
          v-show="vis('chat.permissionMode')"
          :label="label('chat.permissionMode')"
          :description="desc('chat.permissionMode')"
        >
          <USelect
            v-model="chatPermissionMode"
            :items="permissionModeItems"
            value-key="value"
            class="w-48"
          />
        </UFormField>
        <UFormField
          v-show="vis('chat.freshMode')"
          :label="label('chat.freshMode')"
          :description="desc('chat.freshMode')"
        >
          <USwitch v-model="chatFreshMode" />
        </UFormField>
        <UFormField
          v-show="vis('chat.autoTitleRemote')"
          :label="label('chat.autoTitleRemote')"
          :description="desc('chat.autoTitleRemote')"
        >
          <USwitch v-model="chatAutoTitleRemote" />
        </UFormField>
        <UFormField
          v-show="vis('chat.hud.providerUsage')"
          :label="label('chat.hud.providerUsage')"
          :description="desc('chat.hud.providerUsage')"
        >
          <USwitch v-model="chatHudProviderUsage" />
        </UFormField>
        <UFormField
          v-show="vis('chat.hud.bottomBarUsage')"
          :label="label('chat.hud.bottomBarUsage')"
          :description="desc('chat.hud.bottomBarUsage')"
        >
          <USwitch v-model="chatHudBottomBarUsage" />
        </UFormField>
      </div>
    </div>

    <div
      v-show="
        anyVis(
          'chat.allowFafo',
          'chat.allowAutoPermission',
          'chat.showEffortPicker',
          'chat.effortCeiling'
        )
      "
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">Guardrails</p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('chat.allowFafo')"
          :label="label('chat.allowFafo')"
          :description="desc('chat.allowFafo')"
        >
          <template #hint>
            <SettingTierBadge setting-key="chat.allowFafo" />
          </template>
          <USwitch v-model="chatAllowFafo" />
        </UFormField>
        <UFormField
          v-show="vis('chat.allowAutoPermission')"
          :label="label('chat.allowAutoPermission')"
          :description="desc('chat.allowAutoPermission')"
        >
          <template #hint>
            <SettingTierBadge setting-key="chat.allowAutoPermission" />
          </template>
          <USwitch v-model="chatAllowAutoPermission" />
        </UFormField>
        <UFormField
          v-show="vis('chat.showEffortPicker')"
          :label="label('chat.showEffortPicker')"
          :description="desc('chat.showEffortPicker')"
        >
          <template #hint>
            <SettingTierBadge setting-key="chat.showEffortPicker" />
          </template>
          <USwitch v-model="chatShowEffortPicker" />
        </UFormField>
        <UFormField
          v-show="vis('chat.effortCeiling')"
          :label="label('chat.effortCeiling')"
          :description="desc('chat.effortCeiling')"
        >
          <template #hint>
            <SettingTierBadge setting-key="chat.effortCeiling" />
          </template>
          <USelect
            v-model="chatEffortCeiling"
            :items="EFFORT_CEILING_ITEMS"
            value-key="value"
            class="w-40"
          />
        </UFormField>
      </div>
    </div>

    <div
      v-show="
        anyVis(
          'chat.allowMultipleChats',
          'chat.showGroupIconOnTabs',
          'chat.maxConversations',
          'chat.messageWindowSize'
        )
      "
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">History</p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('chat.allowMultipleChats')"
          :label="label('chat.allowMultipleChats')"
          :description="desc('chat.allowMultipleChats')"
        >
          <template #hint>
            <SettingTierBadge setting-key="chat.allowMultipleChats" />
          </template>
          <USwitch v-model="chatAllowMultipleChats" />
        </UFormField>
        <UFormField
          v-show="vis('chat.showGroupIconOnTabs')"
          :label="label('chat.showGroupIconOnTabs')"
          :description="desc('chat.showGroupIconOnTabs')"
        >
          <template #hint>
            <SettingTierBadge setting-key="chat.showGroupIconOnTabs" />
          </template>
          <USwitch v-model="chatShowGroupIconOnTabs" />
        </UFormField>
        <UFormField
          v-show="vis('chat.maxConversations')"
          :label="label('chat.maxConversations')"
          :description="desc('chat.maxConversations')"
        >
          <UInput
            v-model.number="chatMaxConversations"
            type="number"
            :min="5"
            :max="500"
            class="w-32"
          />
        </UFormField>
        <UFormField
          v-show="vis('chat.messageWindowSize')"
          :label="label('chat.messageWindowSize')"
          :description="desc('chat.messageWindowSize')"
        >
          <UInput
            v-model.number="chatMessageWindowSize"
            type="number"
            :min="10"
            :max="500"
            class="w-32"
          />
        </UFormField>
      </div>
    </div>

    <div
      v-show="
        anyVis(
          'chat.verbosityMode',
          'chat.density',
          'chat.subagents.expandByDefault',
          'chat.tools.autoExpandMode',
          'chat.tools.maxVisibleCalls'
        )
      "
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">Transcript</p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('chat.density')"
          :label="label('chat.density')"
          :description="densityDescription"
        >
          <USelect
            v-model="chatDensity"
            :items="densityItems"
            value-key="value"
            class="w-56"
          />
        </UFormField>
        <UFormField
          v-show="vis('chat.verbosityMode')"
          :label="label('chat.verbosityMode')"
          :description="verbosityModeDescription"
        >
          <USelect
            v-model="chatVerbosityMode"
            :items="verbosityModeItems"
            value-key="value"
            class="w-56"
          />
        </UFormField>
        <UFormField
          v-show="vis('chat.subagents.expandByDefault')"
          :label="label('chat.subagents.expandByDefault')"
          :description="desc('chat.subagents.expandByDefault')"
        >
          <USwitch v-model="chatSubagentsExpandByDefault" />
        </UFormField>
        <UFormField
          v-show="vis('chat.tools.autoExpandMode')"
          :label="label('chat.tools.autoExpandMode')"
          :description="desc('chat.tools.autoExpandMode')"
        >
          <USelect
            v-model="chatToolsAutoExpandMode"
            :items="TOOL_EXPAND_MODE_ITEMS"
            value-key="value"
            class="w-80"
          />
        </UFormField>
        <UFormField
          v-show="vis('chat.tools.maxVisibleCalls')"
          :label="label('chat.tools.maxVisibleCalls')"
          :description="desc('chat.tools.maxVisibleCalls')"
        >
          <UInput
            v-model.number="chatToolsMaxVisibleCalls"
            type="number"
            :min="1"
            :max="20"
            class="w-32"
          />
        </UFormField>
      </div>
    </div>

    <div
      v-show="anyVis('chat.rolodex.enabled', ...ROLODEX_MARK_KEYS)"
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">Rolodex</p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('chat.rolodex.enabled')"
          :label="label('chat.rolodex.enabled')"
          :description="desc('chat.rolodex.enabled')"
        >
          <template #hint>
            <SettingTierBadge setting-key="chat.rolodex.enabled" />
          </template>
          <USwitch v-model="chatRolodexEnabled" />
        </UFormField>
        <UFormField
          v-for="row in rolodexMarkRows"
          v-show="vis(row.key)"
          :key="row.key"
          :description="desc(row.key)"
        >
          <template #label>
            <span class="flex items-center gap-2">
              <span
                class="size-2 shrink-0 rounded-full"
                :class="ROLODEX_KIND_CLASS[row.kind]"
              />
              {{ label(row.key) }}
            </span>
          </template>
          <USelect
            v-model="row.model.value"
            :items="ROLODEX_SIZE_ITEMS"
            value-key="value"
            :disabled="!chatRolodexEnabled"
            class="w-32"
          />
        </UFormField>
      </div>
    </div>

    <div
      v-show="
        anyVis(
          'chat.queue.autoSend',
          'chat.warnOnAgentSwitch',
          'contextCards.maxPinned',
          'contextCards.autoDismissOnSend'
        )
      "
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">Composer</p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('chat.queue.autoSend')"
          :label="label('chat.queue.autoSend')"
          :description="desc('chat.queue.autoSend')"
        >
          <USwitch v-model="chatQueueAutoSend" />
        </UFormField>
        <UFormField
          v-show="vis('chat.warnOnAgentSwitch')"
          :label="label('chat.warnOnAgentSwitch')"
          :description="desc('chat.warnOnAgentSwitch')"
        >
          <USwitch v-model="chatWarnOnAgentSwitch" />
        </UFormField>
        <UFormField
          v-show="vis('contextCards.maxPinned')"
          :label="label('contextCards.maxPinned')"
          :description="desc('contextCards.maxPinned')"
        >
          <UInput
            v-model.number="maxPinned"
            type="number"
            :min="1"
            :max="20"
            class="w-24"
          />
        </UFormField>
        <UFormField
          v-show="vis('contextCards.autoDismissOnSend')"
          :label="label('contextCards.autoDismissOnSend')"
          :description="desc('contextCards.autoDismissOnSend')"
        >
          <USwitch v-model="autoDismissOnSend" />
        </UFormField>
      </div>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsFields, settingModel } from '@renderer/composables/useSettingsFields'
import { ROLODEX_KIND_CLASS } from '@renderer/composables/useChatRolodex'
import {
  SETTINGS_METADATA,
  type ChatDensity,
  type ChatRolodexKind,
  type ChatVerbosityMode,
  type ChatEffortCeiling,
  type LastComposerSelection
} from '@shared/settings/schema'
import SettingsSection from './SettingsSection.vue'
import SettingTierBadge from './SettingTierBadge.vue'
import AgentSelector from '@renderer/components/shared/AgentSelector.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label, desc } = useSettingsFields(props)

const settingsStore = useSettingsStore()

const chatAllowMultipleChats = settingModel('chat.allowMultipleChats')
const chatShowGroupIconOnTabs = settingModel('chat.showGroupIconOnTabs')
const chatAllowFafo = settingModel('chat.allowFafo')
const chatAllowAutoPermission = settingModel('chat.allowAutoPermission')
const chatShowEffortPicker = settingModel('chat.showEffortPicker')

const EFFORT_CEILING_ITEMS: Array<{ label: string; value: ChatEffortCeiling }> = [
  { label: 'Unlimited', value: 'unlimited' },
  { label: 'Ultracode', value: 'ultracode' },
  { label: 'Max', value: 'max' },
  { label: 'XHigh', value: 'xhigh' },
  { label: 'High', value: 'high' },
  { label: 'Medium', value: 'medium' },
  { label: 'Low', value: 'low' }
]

const chatEffortCeiling = settingModel('chat.effortCeiling')
const chatDefaultModel = settingModel('chat.defaultModel')

const WORKING_DIR_ITEMS = [
  { label: 'Active repo', value: 'activeRepo' },
  { label: 'PM root', value: 'pmRoot' }
]

const chatDefaultCwd = settingModel('chat.defaultCwd')

// Reka's <SelectItem> rejects an empty-string value (it's reserved for clearing
// the selection), so the "Default" (inherit / no explicit effort) choice uses a
// sentinel that the computed getter/setter maps to/from the stored '' value.
const EFFORT_DEFAULT = '__default__'

const lastComposerEffortItems = [
  { label: 'Default', value: EFFORT_DEFAULT },
  { label: 'Ultracode', value: 'ultracode' },
  { label: 'Max', value: 'max' },
  { label: 'XHigh', value: 'xhigh' },
  { label: 'High', value: 'high' },
  { label: 'Medium', value: 'medium' },
  { label: 'Low', value: 'low' },
  { label: 'None', value: 'none' }
]

function patchLastComposer(patch: Partial<LastComposerSelection>): void {
  const current = settingsStore.get('chat.lastComposerSelection')
  void settingsStore.set('chat.lastComposerSelection', { ...current, ...patch })
}

const lastComposerAgentId = computed({
  get: () => {
    const sticky = settingsStore.get('chat.lastComposerSelection')
    return sticky.agentId || (settingsStore.get('chat.defaultModel') as string)
  },
  set: (v: string) => patchLastComposer({ agentId: v })
})

const lastComposerEffort = computed({
  get: () => settingsStore.get('chat.lastComposerSelection').effort || EFFORT_DEFAULT,
  set: (v: string) => patchLastComposer({ effort: v === EFFORT_DEFAULT ? '' : v })
})

const chatFreshMode = settingModel('chat.freshMode')
const chatAutoTitleRemote = settingModel('chat.autoTitleRemote')
const chatHudProviderUsage = settingModel('chat.hud.providerUsage')
const chatHudBottomBarUsage = settingModel('chat.hud.bottomBarUsage')
const chatMessageWindowSize = settingModel('chat.messageWindowSize')
const chatMaxConversations = settingModel('chat.maxConversations')
const chatWarnOnAgentSwitch = settingModel('chat.warnOnAgentSwitch')

const permissionModeItems = [
  { label: 'Default', value: 'default' },
  { label: 'Auto', value: 'auto' },
  { label: 'Plan', value: 'plan' }
]

const chatPermissionMode = settingModel('chat.permissionMode')

const densityItems: Array<{ label: string; value: ChatDensity }> = [
  { label: 'Tight', value: 'tight' },
  { label: 'Cozy', value: 'cozy' },
  { label: 'Spacious', value: 'spacious' }
]

const DENSITY_DESCRIPTIONS: Record<ChatDensity, string> = {
  tight: 'Compact baseline spacing (1×) and line height — fits the most content on screen.',
  cozy: 'Balanced breathing room (1.5× Tight) across messages, paragraphs, tool rounds and lines of text.',
  spacious:
    'Generous, airy spacing (2× Tight) and open line height for long-form reading and review.'
}

const chatDensity = settingModel('chat.density')

const densityDescription = computed(
  () => DENSITY_DESCRIPTIONS[chatDensity.value] ?? DENSITY_DESCRIPTIONS.cozy
)

const verbosityModeItems: Array<{ label: string; value: ChatVerbosityMode }> = [
  { label: 'Quiet', value: 'quiet' },
  { label: 'Compact', value: 'compact' },
  { label: 'Standard', value: 'default' },
  { label: 'Verbose', value: 'verbose' }
]

const VERBOSITY_DESCRIPTIONS: Record<ChatVerbosityMode, string> = {
  quiet: 'Messages and rich UI only — hides tool rounds and thinking.',
  compact: 'Compact tool chips; finished rounds auto-collapse into a summary row.',
  default: 'Structured tool-call cards with normal expansion; hides thinking.',
  verbose: "Tool-call cards plus the agent's thinking as it arrives."
}

const chatVerbosityMode = settingModel('chat.verbosityMode')

const verbosityModeDescription = computed(
  () => VERBOSITY_DESCRIPTIONS[chatVerbosityMode.value] ?? VERBOSITY_DESCRIPTIONS.default
)

const chatQueueAutoSend = settingModel('chat.queue.autoSend')
const chatSubagentsExpandByDefault = settingModel('chat.subagents.expandByDefault')

const TOOL_EXPAND_MODE_ITEMS = [
  { label: 'Active tool only (auto-collapse when done)', value: 'active-only' },
  { label: 'Always collapsed', value: 'never' },
  { label: 'Always expanded', value: 'always' }
]

const chatToolsAutoExpandMode = settingModel('chat.tools.autoExpandMode')
const chatToolsMaxVisibleCalls = settingModel('chat.tools.maxVisibleCalls')

const chatRolodexEnabled = settingModel('chat.rolodex.enabled')
const ROLODEX_SIZE_ITEMS = [
  { label: 'Off', value: 'off' },
  { label: 'Small', value: 'small' },
  { label: 'Medium', value: 'medium' },
  { label: 'Large', value: 'large' }
]
// One row per kind, generated from the metadata in its order.
const rolodexMarkRows = SETTINGS_METADATA.filter((m) =>
  m.key.startsWith('chat.rolodex.marks.')
).map((m) => {
  const key = m.key as `chat.rolodex.marks.${ChatRolodexKind}`
  const kind = key.slice('chat.rolodex.marks.'.length) as ChatRolodexKind
  return { kind, key, model: settingModel(key) }
})
const ROLODEX_MARK_KEYS = rolodexMarkRows.map((row) => row.key)

// ── Context cards ─────────────────────────────────────────────────────────────

const maxPinned = settingModel('contextCards.maxPinned')
const autoDismissOnSend = settingModel('contextCards.autoDismissOnSend')
</script>
