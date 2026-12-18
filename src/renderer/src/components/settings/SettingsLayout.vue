<template>
  <SettingsSection section="layout">
    <div class="space-y-6">
      <UFormField
        v-show="vis('layout.activePreset')"
        :label="label('layout.activePreset')"
        :description="desc('layout.activePreset')"
      >
        <USelect
          v-model="layoutActivePreset"
          :items="LAYOUT_PRESET_ITEMS"
          value-key="value"
          class="w-40"
        />
      </UFormField>

      <UFormField
        v-show="vis('layout.allowEditorMode')"
        :label="label('layout.allowEditorMode')"
        :description="desc('layout.allowEditorMode')"
      >
        <template #hint>
          <SettingTierBadge setting-key="layout.allowEditorMode" />
        </template>
        <USwitch v-model="layoutAllowEditorMode" />
      </UFormField>

      <UFormField
        v-show="vis('layout.defaultMode')"
        :label="label('layout.defaultMode')"
        :description="
          layoutAllowEditorMode
            ? 'Workspace mode used on first launch when none has been stored yet. Chat Mode keeps a protected conversation zone; Editor Mode does not.'
            : 'Always Chat Mode while Allow Editor Mode is off.'
        "
      >
        <USelect
          v-model="layoutDefaultMode"
          :items="LAYOUT_MODE_ITEMS"
          :disabled="!layoutAllowEditorMode"
          value-key="value"
          class="w-40"
        />
      </UFormField>

      <UFormField
        v-show="vis('workspace.chatToEditKeepChat')"
        :label="label('workspace.chatToEditKeepChat')"
        :description="desc('workspace.chatToEditKeepChat')"
      >
        <USwitch
          v-model="workspaceChatToEditKeepChat"
          :disabled="!layoutAllowEditorMode"
        />
      </UFormField>

      <UFormField
        v-show="vis('workspace.editToChatFocusLatest')"
        :label="label('workspace.editToChatFocusLatest')"
        :description="desc('workspace.editToChatFocusLatest')"
      >
        <USwitch
          v-model="workspaceEditToChatFocusLatest"
          :disabled="!layoutAllowEditorMode"
        />
      </UFormField>

      <UFormField
        v-show="vis('layout.edgeAutoHide')"
        :label="label('layout.edgeAutoHide')"
        :description="desc('layout.edgeAutoHide')"
      >
        <USwitch v-model="layoutEdgeAutoHide" />
      </UFormField>

      <div
        v-show="anyVis(...PANEL_FLAG_KEYS)"
        class="space-y-4"
      >
        <p class="type-section-label text-muted">Panels</p>
        <UFormField
          v-for="flag in PANEL_FLAGS"
          v-show="vis(flag.key)"
          :key="flag.key"
          :label="flag.label"
          :description="flag.description"
        >
          <template #hint>
            <SettingTierBadge :setting-key="flag.key" />
          </template>
          <USwitch
            :model-value="settingsStore.get(flag.key) as boolean"
            @update:model-value="(v: boolean) => settingsStore.set(flag.key, v)"
          />
        </UFormField>
      </div>

      <div
        v-show="anyVis(...HUB_FLAG_KEYS, 'hub.warmSpaces')"
        class="space-y-4"
      >
        <p class="type-section-label text-muted">Hub</p>
        <UFormField
          v-show="vis('hub.warmSpaces')"
          :label="label('hub.warmSpaces')"
          :description="desc('hub.warmSpaces')"
        >
          <template #hint>
            <SettingTierBadge setting-key="hub.warmSpaces" />
          </template>
          <UInputNumber
            v-model="hubWarmSpaces"
            :min="1"
            :max="8"
            class="w-36"
          />
        </UFormField>
        <UFormField
          v-for="flag in HUB_FLAGS"
          v-show="vis(flag.key)"
          :key="flag.key"
          :label="flag.label"
          :description="flag.description"
        >
          <USwitch
            :model-value="settingsStore.get(flag.key)"
            @update:model-value="(v: boolean) => settingsStore.set(flag.key, v)"
          />
        </UFormField>
      </div>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { SETTINGS_METADATA, type SettingsSchema } from '@shared/settings'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsFields, settingModel } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'
import SettingTierBadge from './SettingTierBadge.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label, desc } = useSettingsFields(props)

// `panels.enabled.<id>` availability flags (WS24-2), one switch each.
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
// The Hub's remembered layout (WS35-8), also toggled in place.
const HUB_FLAG_KEYS = [
  'hub.columnExpanded',
  'hub.rightColumnExpanded',
  'hub.stripOpen'
] as const satisfies readonly (keyof SettingsSchema)[]

/** One switch per boolean key, labelled and described from its metadata. */
function flagFields<K extends keyof SettingsSchema>(
  keys: readonly K[]
): { key: K; label: string; description?: string }[] {
  return keys.map((key) => ({
    key,
    label: label(key),
    description: SETTINGS_METADATA.find((m) => m.key === key)?.description
  }))
}
const PANEL_FLAGS = flagFields(PANEL_FLAG_KEYS)
const HUB_FLAGS = flagFields(HUB_FLAG_KEYS)

const settingsStore = useSettingsStore()

const LAYOUT_PRESET_ITEMS = [
  { label: 'Orchestration', value: 'Orchestration' },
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
const workspaceChatToEditKeepChat = settingModel('workspace.chatToEditKeepChat')
const workspaceEditToChatFocusLatest = settingModel('workspace.editToChatFocusLatest')
const hubWarmSpaces = settingModel('hub.warmSpaces')

const layoutDefaultMode = computed({
  get: () =>
    layoutAllowEditorMode.value
      ? (settingsStore.get('layout.defaultMode') as 'chat' | 'editor')
      : 'chat',
  set: (v: 'chat' | 'editor') => settingsStore.set('layout.defaultMode', v)
})
</script>
