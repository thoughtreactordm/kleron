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
      v-show="anyVis('chat.allowMultipleChats', 'chat.maxConversations', 'chat.messageWindowSize')"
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
          'chat.densityMode',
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
          v-show="vis('chat.densityMode')"
          :label="label('chat.densityMode')"
          :description="densityModeDescription"
        >
          <USelect
            v-model="chatDensityMode"
            :items="densityModeItems"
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
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import type {
  ChatDensityMode,
  ChatEffortCeiling,
  ChatToolAutoExpandMode,
  LastComposerSelection,
  SettingsSchema
} from '@shared/settings/schema'
import SettingsSection from './SettingsSection.vue'
import SettingTierBadge from './SettingTierBadge.vue'
import AgentSelector from '@renderer/components/shared/AgentSelector.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label, desc } = useSettingsFields(props)

const settingsStore = useSettingsStore()

const chatAllowMultipleChats = computed({
  get: () => settingsStore.get('chat.allowMultipleChats') as boolean,
  set: (v: boolean) => settingsStore.set('chat.allowMultipleChats', v)
})

const chatAllowFafo = computed({
  get: () => settingsStore.get('chat.allowFafo') as boolean,
  set: (v: boolean) => settingsStore.set('chat.allowFafo', v)
})

const chatAllowAutoPermission = computed({
  get: () => settingsStore.get('chat.allowAutoPermission') as boolean,
  set: (v: boolean) => settingsStore.set('chat.allowAutoPermission', v)
})

const chatShowEffortPicker = computed({
  get: () => settingsStore.get('chat.showEffortPicker') as boolean,
  set: (v: boolean) => settingsStore.set('chat.showEffortPicker', v)
})

const EFFORT_CEILING_ITEMS: Array<{ label: string; value: ChatEffortCeiling }> = [
  { label: 'Unlimited', value: 'unlimited' },
  { label: 'Ultracode', value: 'ultracode' },
  { label: 'Max', value: 'max' },
  { label: 'XHigh', value: 'xhigh' },
  { label: 'High', value: 'high' },
  { label: 'Medium', value: 'medium' },
  { label: 'Low', value: 'low' }
]

const chatEffortCeiling = computed({
  get: () => settingsStore.get('chat.effortCeiling') as ChatEffortCeiling,
  set: (v: ChatEffortCeiling) => settingsStore.set('chat.effortCeiling', v)
})

const chatDefaultModel = computed({
  get: () => settingsStore.get('chat.defaultModel') as string,
  set: (v: string) => settingsStore.set('chat.defaultModel', v)
})

const WORKING_DIR_ITEMS = [
  { label: 'Active repo', value: 'activeRepo' },
  { label: 'PM root', value: 'pmRoot' }
]

const chatDefaultCwd = computed({
  get: () => settingsStore.get('chat.defaultCwd'),
  set: (v: string) => settingsStore.set('chat.defaultCwd', v as SettingsSchema['chat.defaultCwd'])
})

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

const chatFreshMode = computed({
  get: () => settingsStore.get('chat.freshMode') as boolean,
  set: (v: boolean) => settingsStore.set('chat.freshMode', v)
})
const chatHudProviderUsage = computed({
  get: () => settingsStore.get('chat.hud.providerUsage') as boolean,
  set: (v: boolean) => settingsStore.set('chat.hud.providerUsage', v)
})
const chatHudBottomBarUsage = computed({
  get: () => settingsStore.get('chat.hud.bottomBarUsage') as boolean,
  set: (v: boolean) => settingsStore.set('chat.hud.bottomBarUsage', v)
})

const chatMessageWindowSize = computed({
  get: () => settingsStore.get('chat.messageWindowSize') as number,
  set: (v: number) => settingsStore.set('chat.messageWindowSize', v)
})

const chatMaxConversations = computed({
  get: () => settingsStore.get('chat.maxConversations') as number,
  set: (v: number) => settingsStore.set('chat.maxConversations', v)
})

const chatWarnOnAgentSwitch = computed({
  get: () => settingsStore.get('chat.warnOnAgentSwitch') as boolean,
  set: (v: boolean) => settingsStore.set('chat.warnOnAgentSwitch', v)
})

const permissionModeItems = [
  { label: 'Default', value: 'default' },
  { label: 'Auto', value: 'auto' },
  { label: 'Plan', value: 'plan' }
]

const chatPermissionMode = computed({
  get: () => settingsStore.get('chat.permissionMode'),
  set: (v: 'default' | 'auto' | 'plan') => settingsStore.set('chat.permissionMode', v)
})

const densityModeItems: Array<{ label: string; value: ChatDensityMode }> = [
  { label: 'Default / Cozy', value: 'default' },
  { label: 'Spacious', value: 'spacious' },
  { label: 'Compact', value: 'compact' },
  { label: 'Quiet', value: 'quiet' },
  { label: 'Verbose', value: 'verbose' }
]

const DENSITY_DESCRIPTIONS: Record<ChatDensityMode, string> = {
  default: 'Roomy spacing with tool activity fully expanded.',
  spacious: 'Airy spacing with tool-call cards kept open inside a subtle group box.',
  compact: 'Tighter spacing; tool rounds auto-collapse when done.',
  quiet: 'Tight spacing; hide tool results — messages and rich UI only.',
  verbose: "Default spacing, plus the agent's thoughts as they arrive. Every other mode hides them."
}

const chatDensityMode = computed({
  get: () => settingsStore.get('chat.densityMode') as ChatDensityMode,
  set: (v: ChatDensityMode) => settingsStore.set('chat.densityMode', v)
})

const densityModeDescription = computed(
  () => DENSITY_DESCRIPTIONS[chatDensityMode.value] ?? DENSITY_DESCRIPTIONS.default
)

const chatQueueAutoSend = computed({
  get: () => settingsStore.get('chat.queue.autoSend') as boolean,
  set: (v: boolean) => settingsStore.set('chat.queue.autoSend', v)
})

const chatSubagentsExpandByDefault = computed({
  get: () => settingsStore.get('chat.subagents.expandByDefault') as boolean,
  set: (v: boolean) => settingsStore.set('chat.subagents.expandByDefault', v)
})

const TOOL_EXPAND_MODE_ITEMS = [
  { label: 'Active tool only (auto-collapse when done)', value: 'active-only' },
  { label: 'Always collapsed', value: 'never' },
  { label: 'Always expanded', value: 'always' }
]

const chatToolsAutoExpandMode = computed({
  get: () =>
    (settingsStore.get('chat.tools.autoExpandMode') as ChatToolAutoExpandMode) ?? 'active-only',
  set: (v: ChatToolAutoExpandMode) => settingsStore.set('chat.tools.autoExpandMode', v)
})

const chatToolsMaxVisibleCalls = computed({
  get: () => (settingsStore.get('chat.tools.maxVisibleCalls') as number) ?? 4,
  set: (v: number) => settingsStore.set('chat.tools.maxVisibleCalls', v)
})

// ── Context cards ─────────────────────────────────────────────────────────────

const maxPinned = computed({
  get: () => settingsStore.get('contextCards.maxPinned') as number,
  set: (v: number) => settingsStore.set('contextCards.maxPinned', v)
})

const autoDismissOnSend = computed({
  get: () => settingsStore.get('contextCards.autoDismissOnSend') as boolean,
  set: (v: boolean) => settingsStore.set('contextCards.autoDismissOnSend', v)
})
</script>
