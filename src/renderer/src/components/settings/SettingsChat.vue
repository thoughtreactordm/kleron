<template>
  <SettingsSection section="chat">
    <div
      v-show="
        anyVis(
          'chat.lastComposerSelection',
          'chat.defaultModel',
          'chat.defaultCwd',
          'chat.permissionMode',
          'chat.autoTitleRemote',
          'chat.hud.providerUsage',
          'chat.hud.bottomBarUsage',
          'chat.compaction.driftWarningCount',
          'chat.compaction.httpEnabled',
          'chat.compaction.httpTriggerRatio',
          'chat.compaction.httpKeepToolTurns'
        )
      "
    >
      <p class="type-section-label text-muted mb-4">New Conversations</p>
      <div class="space-y-6">
        <SettingsField
          v-show="vis('chat.lastComposerSelection')"
          setting-key="chat.lastComposerSelection"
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
        </SettingsField>
        <SettingsField
          v-show="vis('chat.defaultModel')"
          setting-key="chat.defaultModel"
        >
          <AgentSelector
            :selected-id="chatDefaultModel"
            block
            variant="outline"
            class="w-64"
            @select="chatDefaultModel = $event"
          />
        </SettingsField>
        <SettingsField
          v-show="vis('chat.defaultCwd')"
          setting-key="chat.defaultCwd"
        >
          <SettingControl
            setting-key="chat.defaultCwd"
            :items="WORKING_DIR_ITEMS"
          />
        </SettingsField>
        <SettingsField
          v-show="vis('chat.permissionMode')"
          setting-key="chat.permissionMode"
        >
          <SettingControl
            setting-key="chat.permissionMode"
            :items="permissionModeItems"
          />
        </SettingsField>
        <SettingsField
          v-show="vis('chat.autoTitleRemote')"
          setting-key="chat.autoTitleRemote"
        >
          <USwitch v-model="chatAutoTitleRemote" />
        </SettingsField>
        <SettingsField
          v-show="vis('chat.hud.providerUsage')"
          setting-key="chat.hud.providerUsage"
        >
          <USwitch v-model="chatHudProviderUsage" />
        </SettingsField>
        <SettingsField
          v-show="vis('chat.hud.bottomBarUsage')"
          setting-key="chat.hud.bottomBarUsage"
        >
          <USwitch v-model="chatHudBottomBarUsage" />
        </SettingsField>
        <SettingsField
          v-show="vis('chat.compaction.driftWarningCount')"
          setting-key="chat.compaction.driftWarningCount"
        >
          <SettingControl setting-key="chat.compaction.driftWarningCount" />
        </SettingsField>
        <SettingsField
          v-show="vis('chat.compaction.httpEnabled')"
          setting-key="chat.compaction.httpEnabled"
        >
          <USwitch v-model="chatCompactionHttpEnabled" />
        </SettingsField>
        <template v-if="chatCompactionHttpEnabled">
          <SettingsField
            v-show="vis('chat.compaction.httpTriggerRatio')"
            setting-key="chat.compaction.httpTriggerRatio"
          >
            <SettingControl setting-key="chat.compaction.httpTriggerRatio" />
          </SettingsField>
          <SettingsField
            v-show="vis('chat.compaction.httpKeepToolTurns')"
            setting-key="chat.compaction.httpKeepToolTurns"
          >
            <SettingControl setting-key="chat.compaction.httpKeepToolTurns" />
          </SettingsField>
        </template>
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
        <SettingsField
          v-show="vis('chat.allowFafo')"
          setting-key="chat.allowFafo"
        >
          <USwitch v-model="chatAllowFafo" />
        </SettingsField>
        <SettingsField
          v-show="vis('chat.allowAutoPermission')"
          setting-key="chat.allowAutoPermission"
        >
          <USwitch v-model="chatAllowAutoPermission" />
        </SettingsField>
        <SettingsField
          v-show="vis('chat.showEffortPicker')"
          setting-key="chat.showEffortPicker"
        >
          <USwitch v-model="chatShowEffortPicker" />
        </SettingsField>
        <SettingsField
          v-show="vis('chat.effortCeiling')"
          setting-key="chat.effortCeiling"
        >
          <SettingControl
            setting-key="chat.effortCeiling"
            :items="EFFORT_CEILING_ITEMS"
            width-class="w-40"
          />
        </SettingsField>
      </div>
    </div>

    <div
      v-show="
        anyVis(
          'chat.allowMultipleChats',
          'chat.showGroupIconOnTabs',
          'chat.showSpinOffActions',
          'chat.showRewindAction',
          'chat.maxConversations',
          'chat.messageWindowSize'
        )
      "
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">History</p>
      <div class="space-y-6">
        <SettingsField
          v-show="vis('chat.allowMultipleChats')"
          setting-key="chat.allowMultipleChats"
        >
          <USwitch v-model="chatAllowMultipleChats" />
        </SettingsField>
        <SettingsField
          v-show="vis('chat.showGroupIconOnTabs')"
          setting-key="chat.showGroupIconOnTabs"
        >
          <USwitch v-model="chatShowGroupIconOnTabs" />
        </SettingsField>
        <SettingsField
          v-show="vis('chat.showSpinOffActions')"
          setting-key="chat.showSpinOffActions"
        >
          <USwitch v-model="chatShowSpinOffActions" />
        </SettingsField>
        <SettingsField
          v-show="vis('chat.showRewindAction')"
          setting-key="chat.showRewindAction"
        >
          <USwitch v-model="chatShowRewindAction" />
        </SettingsField>
        <SettingsField
          v-show="vis('chat.maxConversations')"
          setting-key="chat.maxConversations"
        >
          <SettingControl setting-key="chat.maxConversations" />
        </SettingsField>
        <SettingsField
          v-show="vis('chat.messageWindowSize')"
          setting-key="chat.messageWindowSize"
        >
          <SettingControl setting-key="chat.messageWindowSize" />
        </SettingsField>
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
        <SettingsField
          v-show="vis('chat.density')"
          setting-key="chat.density"
          :inline-hint="densityDescription"
        >
          <SettingControl
            setting-key="chat.density"
            :items="densityItems"
          />
        </SettingsField>
        <SettingsField
          v-show="vis('chat.verbosityMode')"
          setting-key="chat.verbosityMode"
          :inline-hint="verbosityModeDescription"
        >
          <SettingControl
            setting-key="chat.verbosityMode"
            :items="verbosityModeItems"
          />
        </SettingsField>
        <SettingsField
          v-show="vis('chat.subagents.expandByDefault')"
          setting-key="chat.subagents.expandByDefault"
        >
          <USwitch v-model="chatSubagentsExpandByDefault" />
        </SettingsField>
        <SettingsField
          v-show="vis('chat.tools.autoExpandMode')"
          setting-key="chat.tools.autoExpandMode"
        >
          <SettingControl
            setting-key="chat.tools.autoExpandMode"
            :items="TOOL_EXPAND_MODE_ITEMS"
            width-class="w-80"
          />
        </SettingsField>
        <SettingsField
          v-show="vis('chat.tools.maxVisibleCalls')"
          setting-key="chat.tools.maxVisibleCalls"
        >
          <SettingControl setting-key="chat.tools.maxVisibleCalls" />
        </SettingsField>
      </div>
    </div>

    <div
      v-show="anyVis('chat.rolodex.enabled', ...ROLODEX_MARK_KEYS)"
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">Chat Radar</p>
      <div class="space-y-6">
        <SettingsField
          v-show="vis('chat.rolodex.enabled')"
          setting-key="chat.rolodex.enabled"
        >
          <USwitch v-model="chatRolodexEnabled" />
        </SettingsField>
        <SettingsField
          v-for="row in rolodexMarkRows"
          v-show="vis(row.key)"
          :key="row.key"
          :setting-key="row.key"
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
          <SettingControl
            :setting-key="row.key"
            :items="ROLODEX_SIZE_ITEMS"
            :disabled="!chatRolodexEnabled"
            size="xs"
          />
        </SettingsField>
      </div>
    </div>

    <div
      v-show="
        anyVis(
          'chat.handoff.enabled',
          'chat.handoff.mode',
          'chat.handoff.verbatimTokenBudget',
          'chat.handoff.keepRecentTurns'
        )
      "
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">Agent Handoff</p>
      <div class="space-y-6">
        <SettingsField
          v-show="vis('chat.handoff.enabled')"
          setting-key="chat.handoff.enabled"
        >
          <USwitch v-model="chatHandoffEnabled" />
        </SettingsField>
        <UCollapsible
          v-if="
            chatHandoffEnabled &&
            anyVis(
              'chat.handoff.mode',
              'chat.handoff.verbatimTokenBudget',
              'chat.handoff.keepRecentTurns'
            )
          "
          :open="handoffTuningOpen || handoffTuningFiltered"
          @update:open="handoffTuningOpen = $event"
        >
          <UButton
            label="Advanced handoff tuning"
            color="neutral"
            variant="ghost"
            size="xs"
            icon="i-tabler-adjustments-horizontal"
            :trailing-icon="
              handoffTuningOpen || handoffTuningFiltered
                ? 'i-tabler-chevron-up'
                : 'i-tabler-chevron-down'
            "
            class="text-muted"
          />
          <template #content>
            <div class="mt-4 space-y-6 border-l border-default pl-4">
              <SettingsField
                v-show="vis('chat.handoff.mode')"
                setting-key="chat.handoff.mode"
              >
                <SettingControl
                  v-model="chatHandoffMode"
                  setting-key="chat.handoff.mode"
                  :items="HANDOFF_MODE_ITEMS"
                />
              </SettingsField>
              <SettingsField
                v-show="vis('chat.handoff.verbatimTokenBudget')"
                setting-key="chat.handoff.verbatimTokenBudget"
              >
                <SettingControl
                  v-model="chatHandoffVerbatimTokenBudget"
                  setting-key="chat.handoff.verbatimTokenBudget"
                />
              </SettingsField>
              <SettingsField
                v-show="vis('chat.handoff.keepRecentTurns')"
                setting-key="chat.handoff.keepRecentTurns"
              >
                <SettingControl
                  v-model="chatHandoffKeepRecentTurns"
                  setting-key="chat.handoff.keepRecentTurns"
                />
              </SettingsField>
            </div>
          </template>
        </UCollapsible>
      </div>
    </div>

    <div
      v-show="
        anyVis(
          'chat.queue.autoSend',
          'chat.autoContinue.enabled',
          'chat.retry.keepAnswers',
          'contextCards.maxPinned',
          'contextCards.autoDismissOnSend'
        )
      "
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">Composer</p>
      <div class="space-y-6">
        <SettingsField
          v-show="vis('chat.queue.autoSend')"
          setting-key="chat.queue.autoSend"
        >
          <USwitch v-model="chatQueueAutoSend" />
        </SettingsField>
        <SettingsField
          v-show="vis('chat.autoContinue.enabled')"
          setting-key="chat.autoContinue.enabled"
        >
          <USwitch v-model="chatAutoContinue" />
        </SettingsField>
        <SettingsField
          v-show="vis('chat.retry.keepAnswers')"
          setting-key="chat.retry.keepAnswers"
        >
          <USwitch v-model="keepAnswers" />
        </SettingsField>
        <SettingsField
          v-show="vis('contextCards.maxPinned')"
          setting-key="contextCards.maxPinned"
        >
          <SettingControl setting-key="contextCards.maxPinned" />
        </SettingsField>
        <SettingsField
          v-show="vis('contextCards.autoDismissOnSend')"
          setting-key="contextCards.autoDismissOnSend"
        >
          <USwitch v-model="autoDismissOnSend" />
        </SettingsField>
      </div>
    </div>

    <div
      v-show="anyVis('missions.defaultAutoResume', 'missions.maxAutoTurns')"
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">Missions</p>
      <div class="space-y-6">
        <SettingsField
          v-show="vis('missions.defaultAutoResume')"
          setting-key="missions.defaultAutoResume"
        >
          <USwitch v-model="missionsDefaultAutoResume" />
        </SettingsField>
        <SettingsField
          v-show="vis('missions.maxAutoTurns')"
          setting-key="missions.maxAutoTurns"
        >
          <SettingControl
            v-model="missionsMaxAutoTurns"
            setting-key="missions.maxAutoTurns"
          />
        </SettingsField>
      </div>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsFields, settingModel } from '@renderer/composables/useSettingsFields'
import { ROLODEX_KIND_CLASS } from '@renderer/composables/useChatRolodex'
import {
  SETTINGS_METADATA,
  type ChatDensity,
  type ChatRolodexKind,
  type ChatVerbosityMode,
  type ChatEffortCeiling,
  type HandoffModeSetting,
  type LastComposerSelection
} from '@shared/settings/schema'
import SettingsSection from './SettingsSection.vue'
import SettingsField from './SettingsField.vue'
import SettingControl from './SettingControl.vue'
import AgentSelector from '@renderer/components/shared/AgentSelector.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label } = useSettingsFields(props)

const settingsStore = useSettingsStore()

const chatAllowMultipleChats = settingModel('chat.allowMultipleChats')
const chatShowGroupIconOnTabs = settingModel('chat.showGroupIconOnTabs')
const chatShowSpinOffActions = settingModel('chat.showSpinOffActions')
const chatShowRewindAction = settingModel('chat.showRewindAction')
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

const chatDefaultModel = settingModel('chat.defaultModel')

const WORKING_DIR_ITEMS = [
  { label: 'Active repo', value: 'activeRepo' },
  { label: 'PM root', value: 'pmRoot' }
]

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

const chatAutoTitleRemote = settingModel('chat.autoTitleRemote')
const chatHudProviderUsage = settingModel('chat.hud.providerUsage')
const chatHudBottomBarUsage = settingModel('chat.hud.bottomBarUsage')
const chatCompactionHttpEnabled = settingModel('chat.compaction.httpEnabled')
const chatHandoffEnabled = settingModel('chat.handoff.enabled')
const chatHandoffMode = settingModel('chat.handoff.mode')
const chatHandoffVerbatimTokenBudget = settingModel('chat.handoff.verbatimTokenBudget')
const chatHandoffKeepRecentTurns = settingModel('chat.handoff.keepRecentTurns')

const HANDOFF_MODE_ITEMS: Array<{ label: string; value: HandoffModeSetting }> = [
  { label: 'Auto', value: 'auto' },
  { label: 'Verbatim', value: 'verbatim' },
  { label: 'Summary', value: 'summary' }
]
const handoffTuningOpen = ref(false)
const handoffTuningFiltered = computed(() => {
  const f = props.filter
  if (!f) return false
  return (
    f.has('chat.handoff.mode') ||
    f.has('chat.handoff.verbatimTokenBudget') ||
    f.has('chat.handoff.keepRecentTurns')
  )
})

const permissionModeItems = [
  { label: 'Default', value: 'default' },
  { label: 'Auto', value: 'auto' },
  { label: 'Plan', value: 'plan' }
]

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
const chatAutoContinue = settingModel('chat.autoContinue.enabled')
const keepAnswers = settingModel('chat.retry.keepAnswers')
const chatSubagentsExpandByDefault = settingModel('chat.subagents.expandByDefault')

const TOOL_EXPAND_MODE_ITEMS = [
  { label: 'Active tool only (auto-collapse when done)', value: 'active-only' },
  { label: 'Always collapsed', value: 'never' },
  { label: 'Always expanded', value: 'always' }
]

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
  return { kind, key }
})
const ROLODEX_MARK_KEYS = rolodexMarkRows.map((row) => row.key)

const autoDismissOnSend = settingModel('contextCards.autoDismissOnSend')
const missionsDefaultAutoResume = settingModel('missions.defaultAutoResume')
const missionsMaxAutoTurns = settingModel('missions.maxAutoTurns')
</script>
