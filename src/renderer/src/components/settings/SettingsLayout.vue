<template>
  <SettingsSection
    label="Layout"
    description="Panel layout presets and per-project persistence."
  >
    <div class="space-y-6">
      <UFormField
        v-show="vis('layout.activePreset')"
        label="Default Preset"
        description="The panel layout applied when opening the app or switching projects."
      >
        <USelect
          v-model="layoutActivePreset"
          :items="LAYOUT_PRESET_ITEMS"
          value-key="value"
          class="w-40"
        />
      </UFormField>

      <UFormField
        v-show="vis('layout.rememberPerProject')"
        label="Remember per Project"
        description="When enabled, the active layout preset is saved and restored separately for each project."
      >
        <USwitch v-model="layoutRememberPerProject" />
      </UFormField>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import SettingsSection from './SettingsSection.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const vis = (id: string): boolean => !props.filter || props.filter.has(id)

const settingsStore = useSettingsStore()

const LAYOUT_PRESET_ITEMS = [
  { label: 'Planning', value: 'Planning' },
  { label: 'Building', value: 'Building' },
  { label: 'Debugging', value: 'Debugging' },
  { label: 'Review', value: 'Review' }
]

const layoutActivePreset = computed({
  get: () => settingsStore.get('layout.activePreset') as string,
  set: (v: string) => settingsStore.set('layout.activePreset', v)
})

const layoutRememberPerProject = computed({
  get: () => settingsStore.get('layout.rememberPerProject') as boolean,
  set: (v: boolean) => settingsStore.set('layout.rememberPerProject', v)
})
</script>
