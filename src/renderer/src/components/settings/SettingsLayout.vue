<template>
  <SettingsSection section="layout">
    <div class="space-y-6">
      <UFormField
        v-show="vis('layout.activePreset')"
        :label="label('layout.activePreset')"
        description="The panel layout applied when opening the app or switching projects (Chat Mode seed)."
      >
        <USelect
          v-model="layoutActivePreset"
          :items="LAYOUT_PRESET_ITEMS"
          value-key="value"
          class="w-40"
        />
      </UFormField>

      <UFormField
        v-show="vis('layout.defaultMode')"
        :label="label('layout.defaultMode')"
        description="Workspace mode used on first launch when none has been stored yet. Chat Mode keeps a protected conversation zone; Editor Mode does not."
      >
        <USelect
          v-model="layoutDefaultMode"
          :items="LAYOUT_MODE_ITEMS"
          value-key="value"
          class="w-40"
        />
      </UFormField>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, label } = useSettingsFields(props)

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

const layoutActivePreset = computed({
  get: () => settingsStore.get('layout.activePreset') as string,
  set: (v: string) => settingsStore.set('layout.activePreset', v)
})

const layoutDefaultMode = computed({
  get: () => settingsStore.get('layout.defaultMode') as 'chat' | 'editor',
  set: (v: 'chat' | 'editor') => settingsStore.set('layout.defaultMode', v)
})
</script>
