<template>
  <SettingsSection section="files">
    <div
      v-show="
        anyVis(
          'explorer.hideIgnoredFiles',
          'explorer.search.maxResults',
          'explorer.deleteUndoSeconds',
          'general.skipDeleteConfirm'
        )
      "
    >
      <p class="type-section-label text-muted mb-4">Explorer</p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('explorer.hideIgnoredFiles')"
          :label="label('explorer.hideIgnoredFiles')"
          description="Drop git-ignored files and folders from the tree entirely. When off, ignored entries stay visible but dimmed."
        >
          <USwitch v-model="hideIgnoredFiles" />
        </UFormField>
        <UFormField
          v-show="vis('explorer.search.maxResults')"
          :label="label('explorer.search.maxResults')"
          description="Most matches a search keeps. Anything past the limit is left out."
        >
          <UInputNumber
            v-model="searchMaxResults"
            :min="100"
            :max="100000"
            :step="100"
            class="w-36"
          />
        </UFormField>
        <UFormField
          v-show="vis('explorer.deleteUndoSeconds')"
          :label="label('explorer.deleteUndoSeconds')"
          description="How long the Undo toast stays after a delete in the Explorer. Afterwards the items go to the OS trash."
        >
          <UInputNumber
            v-model="deleteUndoSeconds"
            :min="3"
            :max="60"
            class="w-36"
          />
        </UFormField>
        <UFormField
          v-show="vis('general.skipDeleteConfirm')"
          :label="label('general.skipDeleteConfirm')"
          description="When enabled, files are deleted immediately without a confirmation dialog."
        >
          <USwitch v-model="skipDeleteConfirm" />
        </UFormField>
      </div>
    </div>

    <div
      v-show="
        anyVis('general.confirmBeforeCheckout', 'git.history.scope', 'git.history.maxCommits')
      "
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">Git</p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('general.confirmBeforeCheckout')"
          :label="label('general.confirmBeforeCheckout')"
          description="Show a warning before switching branches when the working directory has uncommitted changes."
        >
          <USwitch v-model="confirmBeforeCheckout" />
        </UFormField>
        <UFormField
          v-show="vis('git.history.scope')"
          :label="label('git.history.scope')"
          description="Which refs the History panel graph walks. Also switchable from the panel header."
        >
          <USelect
            v-model="historyScope"
            :items="HISTORY_SCOPE_ITEMS"
            value-key="value"
            class="w-56"
          />
        </UFormField>
        <UFormField
          v-show="vis('git.history.maxCommits')"
          :label="label('git.history.maxCommits')"
          description="Most commits the History panel loads, newest first. Older history is cut off at the bottom."
        >
          <UInput
            v-model.number="historyMaxCommits"
            type="number"
            :min="50"
            :max="5000"
            :step="50"
            class="w-24"
          />
        </UFormField>
      </div>
    </div>

    <div
      v-show="anyVis('media.waveformResolution', 'media.defaultPlaybackSpeed')"
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">Media Viewer</p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('media.waveformResolution')"
          :label="label('media.waveformResolution')"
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
          :label="label('media.defaultPlaybackSpeed')"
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
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { GraphScope } from '@shared/gitGraph'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label } = useSettingsFields(props)

const settingsStore = useSettingsStore()

// ── Explorer ──────────────────────────────────────────────────────────────────

const hideIgnoredFiles = computed({
  get: () => settingsStore.get('explorer.hideIgnoredFiles') as boolean,
  set: (v: boolean) => settingsStore.set('explorer.hideIgnoredFiles', v)
})

const searchMaxResults = computed({
  get: () => settingsStore.get('explorer.search.maxResults') as number,
  set: (v: number | null) => {
    if (v == null || !Number.isFinite(v)) return
    settingsStore.set('explorer.search.maxResults', v)
  }
})

const deleteUndoSeconds = computed({
  get: () => settingsStore.get('explorer.deleteUndoSeconds') as number,
  set: (v: number | null) => {
    if (v == null || !Number.isFinite(v)) return
    settingsStore.set('explorer.deleteUndoSeconds', v)
  }
})

const skipDeleteConfirm = computed({
  get: () => settingsStore.get('general.skipDeleteConfirm'),
  set: (v: boolean) => settingsStore.set('general.skipDeleteConfirm', v)
})

// ── Git ───────────────────────────────────────────────────────────────────────

const confirmBeforeCheckout = computed({
  get: () => settingsStore.get('general.confirmBeforeCheckout'),
  set: (v: boolean) => settingsStore.set('general.confirmBeforeCheckout', v)
})

const HISTORY_SCOPE_ITEMS: { label: string; value: GraphScope }[] = [
  { label: 'All refs', value: 'all' },
  { label: 'Local branches and tags', value: 'local' },
  { label: 'Current branch only', value: 'current' }
]

const historyScope = computed({
  get: () => settingsStore.get('git.history.scope') as GraphScope,
  set: (v: GraphScope) => settingsStore.set('git.history.scope', v)
})

const historyMaxCommits = computed({
  get: () => settingsStore.get('git.history.maxCommits') as number,
  set: (v: number) => settingsStore.set('git.history.maxCommits', v)
})

// ── Media viewer ──────────────────────────────────────────────────────────────

const PLAYBACK_SPEED_ITEMS = [
  { label: '0.5x', value: 0.5 },
  { label: '0.75x', value: 0.75 },
  { label: '1x', value: 1 },
  { label: '1.25x', value: 1.25 },
  { label: '1.5x', value: 1.5 },
  { label: '2x', value: 2 }
]

const mediaWaveformResolution = computed({
  get: () => settingsStore.get('media.waveformResolution') as number,
  set: (v: number) => settingsStore.set('media.waveformResolution', v)
})

const mediaDefaultPlaybackSpeed = computed({
  get: () => settingsStore.get('media.defaultPlaybackSpeed') as number,
  set: (v: number) => settingsStore.set('media.defaultPlaybackSpeed', v)
})
</script>
