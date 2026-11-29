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
          :description="desc('explorer.hideIgnoredFiles')"
        >
          <USwitch v-model="hideIgnoredFiles" />
        </UFormField>
        <UFormField
          v-show="vis('explorer.search.maxResults')"
          :label="label('explorer.search.maxResults')"
          :description="desc('explorer.search.maxResults')"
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
          :description="desc('explorer.deleteUndoSeconds')"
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
          :description="desc('general.skipDeleteConfirm')"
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
          :description="desc('general.confirmBeforeCheckout')"
        >
          <USwitch v-model="confirmBeforeCheckout" />
        </UFormField>
        <UFormField
          v-show="vis('git.history.scope')"
          :label="label('git.history.scope')"
          :description="desc('git.history.scope')"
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
          :description="desc('git.history.maxCommits')"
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
          :description="desc('media.waveformResolution')"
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
          :description="desc('media.defaultPlaybackSpeed')"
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

const { vis, anyVis, label, desc } = useSettingsFields(props)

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
