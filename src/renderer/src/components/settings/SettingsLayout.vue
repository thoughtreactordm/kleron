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

      <div v-show="panelDefaultsVisible">
        <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">
          Default Panels
        </p>
        <p class="text-xs text-muted mb-4">
          Which panels open on launch when no saved layout exists. Chat is always visible.
        </p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('panels.defaultVisible.explorer')"
            label="File Explorer"
          >
            <USwitch v-model="panelExplorer" />
          </UFormField>
          <UFormField
            v-show="vis('panels.defaultVisible.terminal')"
            label="Terminal"
          >
            <USwitch v-model="panelTerminal" />
          </UFormField>
          <UFormField
            v-show="vis('panels.defaultVisible.timeline')"
            label="Timeline"
          >
            <USwitch v-model="panelTimeline" />
          </UFormField>
          <UFormField
            v-show="vis('panels.defaultVisible.git')"
            label="Git"
          >
            <USwitch v-model="panelGit" />
          </UFormField>
          <UFormField
            v-show="vis('panels.defaultVisible.editor')"
            label="Editor"
          >
            <USwitch v-model="panelEditor" />
          </UFormField>
          <UFormField
            v-show="vis('panels.defaultVisible.markdown')"
            label="Markdown"
          >
            <USwitch v-model="panelMarkdown" />
          </UFormField>
          <UFormField
            v-show="vis('panels.defaultVisible.preview')"
            label="Preview"
          >
            <USwitch v-model="panelPreview" />
          </UFormField>
        </div>
      </div>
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

const panelDefaultsVisible = computed(
  () =>
    vis('panels.defaultVisible.explorer') ||
    vis('panels.defaultVisible.terminal') ||
    vis('panels.defaultVisible.timeline') ||
    vis('panels.defaultVisible.git') ||
    vis('panels.defaultVisible.editor') ||
    vis('panels.defaultVisible.markdown') ||
    vis('panels.defaultVisible.preview')
)

const panelExplorer = computed({
  get: () => settingsStore.get('panels.defaultVisible.explorer') as boolean,
  set: (v: boolean) => settingsStore.set('panels.defaultVisible.explorer', v)
})

const panelTerminal = computed({
  get: () => settingsStore.get('panels.defaultVisible.terminal') as boolean,
  set: (v: boolean) => settingsStore.set('panels.defaultVisible.terminal', v)
})

const panelTimeline = computed({
  get: () => settingsStore.get('panels.defaultVisible.timeline') as boolean,
  set: (v: boolean) => settingsStore.set('panels.defaultVisible.timeline', v)
})

const panelGit = computed({
  get: () => settingsStore.get('panels.defaultVisible.git') as boolean,
  set: (v: boolean) => settingsStore.set('panels.defaultVisible.git', v)
})

const panelEditor = computed({
  get: () => settingsStore.get('panels.defaultVisible.editor') as boolean,
  set: (v: boolean) => settingsStore.set('panels.defaultVisible.editor', v)
})

const panelMarkdown = computed({
  get: () => settingsStore.get('panels.defaultVisible.markdown') as boolean,
  set: (v: boolean) => settingsStore.set('panels.defaultVisible.markdown', v)
})

const panelPreview = computed({
  get: () => settingsStore.get('panels.defaultVisible.preview') as boolean,
  set: (v: boolean) => settingsStore.set('panels.defaultVisible.preview', v)
})
</script>
