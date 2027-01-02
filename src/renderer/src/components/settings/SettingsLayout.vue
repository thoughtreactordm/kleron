<template>
  <SettingsSection section="layout">
    <div class="space-y-6">
      <SettingsField
        v-show="vis('layout.activePreset')"
        setting-key="layout.activePreset"
      >
        <USelect
          v-model="layoutActivePreset"
          :items="LAYOUT_PRESET_ITEMS"
          value-key="value"
          class="w-40"
        />
      </SettingsField>

      <SettingsField
        v-show="vis('layout.allowEditorMode')"
        setting-key="layout.allowEditorMode"
      >
        <USwitch v-model="layoutAllowEditorMode" />
      </SettingsField>

      <SettingsField
        v-show="vis('layout.defaultMode')"
        setting-key="layout.defaultMode"
        :inline-hint="
          !layoutAllowEditorMode ? 'Locked to Chat Mode while Editor Mode is off.' : undefined
        "
      >
        <SettingControl
          v-model="layoutDefaultMode"
          setting-key="layout.defaultMode"
          :items="LAYOUT_MODE_ITEMS"
          :disabled="!layoutAllowEditorMode"
        />
      </SettingsField>

      <SettingsField
        v-show="vis('workspace.chatToEditKeepChat')"
        setting-key="workspace.chatToEditKeepChat"
      >
        <USwitch
          v-model="workspaceChatToEditKeepChat"
          :disabled="!layoutAllowEditorMode"
        />
      </SettingsField>

      <SettingsField
        v-show="vis('workspace.editToChatFocusLatest')"
        setting-key="workspace.editToChatFocusLatest"
      >
        <USwitch
          v-model="workspaceEditToChatFocusLatest"
          :disabled="!layoutAllowEditorMode"
        />
      </SettingsField>

      <SettingsField
        v-show="vis('layout.edgeAutoHide')"
        setting-key="layout.edgeAutoHide"
      >
        <USwitch v-model="layoutEdgeAutoHide" />
      </SettingsField>

      <div
        v-show="anyVis(...PANEL_FLAG_KEYS)"
        class="space-y-4"
      >
        <p class="type-section-label text-muted">Panels</p>
        <SettingsField
          v-for="key in PANEL_FLAG_KEYS"
          v-show="vis(key)"
          :key="key"
          :setting-key="key"
        >
          <USwitch
            :model-value="settingsStore.get(key) as boolean"
            @update:model-value="(v: boolean) => settingsStore.set(key, v)"
          />
        </SettingsField>
      </div>

      <div
        v-show="anyVis(...HUB_FLAG_KEYS, 'hub.warmSpaces', 'hub.showUsageInStrip')"
        class="space-y-4"
      >
        <p class="type-section-label text-muted">Hub</p>
        <SettingsField
          v-show="vis('hub.showUsageInStrip')"
          setting-key="hub.showUsageInStrip"
        >
          <USwitch v-model="hubShowUsageInStrip" />
        </SettingsField>
        <SettingsField
          v-show="vis('hub.warmSpaces')"
          setting-key="hub.warmSpaces"
        >
          <SettingControl setting-key="hub.warmSpaces" />
        </SettingsField>
        <SettingsField
          v-for="key in HUB_FLAG_KEYS"
          v-show="vis(key)"
          :key="key"
          :setting-key="key"
        >
          <USwitch
            :model-value="settingsStore.get(key)"
            @update:model-value="(v: boolean) => settingsStore.set(key, v)"
          />
        </SettingsField>
      </div>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { SettingsSchema } from '@shared/settings'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsFields, settingModel } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'
import SettingsField from './SettingsField.vue'
import SettingControl from './SettingControl.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis } = useSettingsFields(props)

// `panels.enabled.<id>` availability flags, one switch each.
const PANEL_FLAG_KEYS = [
  'panels.enabled.editor',
  'panels.enabled.terminal',
  'panels.enabled.git',
  'panels.enabled.preview',
  'panels.enabled.agents',
  'panels.enabled.insights',
  'panels.enabled.media',
  'panels.enabled.wellbeing',
  'panels.enabled.widget'
] as const satisfies readonly (keyof SettingsSchema)[]
// The Hub's remembered layout, also toggled in place.
const HUB_FLAG_KEYS = [
  'hub.columnExpanded',
  'hub.rightColumnExpanded',
  'hub.stripOpen'
] as const satisfies readonly (keyof SettingsSchema)[]

const settingsStore = useSettingsStore()

const LAYOUT_PRESET_ITEMS = [
  { label: 'Standard', value: 'Standard' },
  { label: 'Minimal', value: 'Minimal' },
  { label: 'Writing', value: 'Writing' },
  { label: 'Designer', value: 'Designer' },
  { label: 'Agentic', value: 'Agentic' }
]

const LAYOUT_MODE_ITEMS = [
  { label: 'Chat Mode', value: 'chat' },
  { label: 'Editor Mode', value: 'editor' }
]

const layoutActivePreset = settingModel('layout.activePreset')
const layoutAllowEditorMode = settingModel('layout.allowEditorMode')
const layoutEdgeAutoHide = settingModel('layout.edgeAutoHide')
const hubShowUsageInStrip = settingModel('hub.showUsageInStrip')
const workspaceChatToEditKeepChat = settingModel('workspace.chatToEditKeepChat')
const workspaceEditToChatFocusLatest = settingModel('workspace.editToChatFocusLatest')

const layoutDefaultMode = computed({
  get: () =>
    layoutAllowEditorMode.value
      ? (settingsStore.get('layout.defaultMode') as 'chat' | 'editor')
      : 'chat',
  set: (v: string | number) => settingsStore.set('layout.defaultMode', v as 'chat' | 'editor')
})
</script>
