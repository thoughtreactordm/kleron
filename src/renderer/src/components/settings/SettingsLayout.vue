<template>
  <SettingsSection
    label="Layout"
    description="Panel layout presets, workspace mode, and per-project persistence."
  >
    <div class="space-y-6">
      <UFormField
        v-show="vis('layout.activePreset')"
        label="Default Preset"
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
        label="Default Mode"
        description="Workspace mode used on first launch when none has been stored yet. Chat Mode keeps a protected conversation zone; Editor Mode does not."
      >
        <USelect
          v-model="layoutDefaultMode"
          :items="LAYOUT_MODE_ITEMS"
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
        <p class="type-section-label text-muted mb-4">Default Panels</p>
        <p class="text-xs text-muted mb-4">
          Which panels open on launch when no saved layout exists. In Chat Mode a conversation
          occupies the center zone; Editor Mode has no privileged chat zone.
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
            v-show="vis('panels.defaultVisible.agents')"
            label="Agents"
          >
            <USwitch v-model="panelAgents" />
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

      <div v-show="mediaDefaultsVisible">
        <p class="type-section-label text-muted mb-4">Media Panel</p>
        <p class="text-xs text-muted mb-4">
          Defaults for the rich Media panel controls — audio waveform detail and starting playback
          speed.
        </p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('media.waveformResolution')"
            label="Waveform Detail"
            description="Number of bars drawn in the audio waveform. Higher is more detailed but heavier to render."
          >
            <UInput
              v-model.number="mediaWaveformResolution"
              type="number"
              :min="24"
              :max="256"
              :step="1"
              class="w-24"
            />
          </UFormField>
          <UFormField
            v-show="vis('media.defaultPlaybackSpeed')"
            label="Default Playback Speed"
            description="Speed audio and video start playing at."
          >
            <USelect
              v-model="mediaDefaultPlaybackSpeed"
              :items="PLAYBACK_SPEED_ITEMS"
              value-key="value"
              class="w-28"
            />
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

const layoutRememberPerProject = computed({
  get: () => settingsStore.get('layout.rememberPerProject') as boolean,
  set: (v: boolean) => settingsStore.set('layout.rememberPerProject', v)
})

const panelDefaultsVisible = computed(
  () =>
    vis('panels.defaultVisible.explorer') ||
    vis('panels.defaultVisible.terminal') ||
    vis('panels.defaultVisible.agents') ||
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

const panelAgents = computed({
  get: () => settingsStore.get('panels.defaultVisible.agents') as boolean,
  set: (v: boolean) => settingsStore.set('panels.defaultVisible.agents', v)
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

const PLAYBACK_SPEED_ITEMS = [
  { label: '0.5x', value: 0.5 },
  { label: '0.75x', value: 0.75 },
  { label: '1x', value: 1 },
  { label: '1.25x', value: 1.25 },
  { label: '1.5x', value: 1.5 },
  { label: '2x', value: 2 }
]

const mediaDefaultsVisible = computed(
  () => vis('media.waveformResolution') || vis('media.defaultPlaybackSpeed')
)

const mediaWaveformResolution = computed({
  get: () => settingsStore.get('media.waveformResolution') as number,
  set: (v: number) => settingsStore.set('media.waveformResolution', v)
})

const mediaDefaultPlaybackSpeed = computed({
  get: () => settingsStore.get('media.defaultPlaybackSpeed') as number,
  set: (v: number) => settingsStore.set('media.defaultPlaybackSpeed', v)
})
</script>
