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
          <SettingControl setting-key="explorer.search.maxResults" />
        </UFormField>
        <UFormField
          v-show="vis('explorer.deleteUndoSeconds')"
          :label="label('explorer.deleteUndoSeconds')"
          :description="desc('explorer.deleteUndoSeconds')"
        >
          <SettingControl setting-key="explorer.deleteUndoSeconds" />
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
          <SettingControl
            setting-key="git.history.scope"
            :items="HISTORY_SCOPE_ITEMS"
            width-class="w-56"
          />
        </UFormField>
        <UFormField
          v-show="vis('git.history.maxCommits')"
          :label="label('git.history.maxCommits')"
          :description="desc('git.history.maxCommits')"
        >
          <SettingControl setting-key="git.history.maxCommits" />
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
          <SettingControl setting-key="media.waveformResolution" />
        </UFormField>
        <UFormField
          v-show="vis('media.defaultPlaybackSpeed')"
          :label="label('media.defaultPlaybackSpeed')"
          :description="desc('media.defaultPlaybackSpeed')"
        >
          <SettingControl setting-key="media.defaultPlaybackSpeed" />
        </UFormField>
      </div>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import type { GraphScope } from '@shared/gitGraph'
import { useSettingsFields, settingModel } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'
import SettingControl from './SettingControl.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label, desc } = useSettingsFields(props)

// ── Explorer ──────────────────────────────────────────────────────────────────

const hideIgnoredFiles = settingModel('explorer.hideIgnoredFiles')
const skipDeleteConfirm = settingModel('general.skipDeleteConfirm')

// ── Git ───────────────────────────────────────────────────────────────────────

const confirmBeforeCheckout = settingModel('general.confirmBeforeCheckout')

const HISTORY_SCOPE_ITEMS: { label: string; value: GraphScope }[] = [
  { label: 'All refs', value: 'all' },
  { label: 'Local branches and tags', value: 'local' },
  { label: 'Current branch only', value: 'current' }
]
</script>
