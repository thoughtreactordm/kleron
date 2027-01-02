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
        <SettingsField
          v-show="vis('explorer.hideIgnoredFiles')"
          setting-key="explorer.hideIgnoredFiles"
        >
          <USwitch v-model="hideIgnoredFiles" />
        </SettingsField>
        <SettingsField
          v-show="vis('explorer.search.maxResults')"
          setting-key="explorer.search.maxResults"
        >
          <SettingControl setting-key="explorer.search.maxResults" />
        </SettingsField>
        <SettingsField
          v-show="vis('explorer.deleteUndoSeconds')"
          setting-key="explorer.deleteUndoSeconds"
        >
          <SettingControl setting-key="explorer.deleteUndoSeconds" />
        </SettingsField>
        <SettingsField
          v-show="vis('general.skipDeleteConfirm')"
          setting-key="general.skipDeleteConfirm"
        >
          <USwitch v-model="skipDeleteConfirm" />
        </SettingsField>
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
        <SettingsField
          v-show="vis('general.confirmBeforeCheckout')"
          setting-key="general.confirmBeforeCheckout"
        >
          <USwitch v-model="confirmBeforeCheckout" />
        </SettingsField>
        <SettingsField
          v-show="vis('git.history.scope')"
          setting-key="git.history.scope"
        >
          <SettingControl
            setting-key="git.history.scope"
            :items="HISTORY_SCOPE_ITEMS"
            width-class="w-56"
          />
        </SettingsField>
        <SettingsField
          v-show="vis('git.history.maxCommits')"
          setting-key="git.history.maxCommits"
        >
          <SettingControl setting-key="git.history.maxCommits" />
        </SettingsField>
      </div>
    </div>

    <div
      v-show="anyVis('media.waveformResolution', 'media.defaultPlaybackSpeed')"
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">Media Viewer</p>
      <div class="space-y-6">
        <SettingsField
          v-show="vis('media.waveformResolution')"
          setting-key="media.waveformResolution"
        >
          <SettingControl setting-key="media.waveformResolution" />
        </SettingsField>
        <SettingsField
          v-show="vis('media.defaultPlaybackSpeed')"
          setting-key="media.defaultPlaybackSpeed"
        >
          <SettingControl setting-key="media.defaultPlaybackSpeed" />
        </SettingsField>
      </div>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import type { GraphScope } from '@shared/gitGraph'
import { useSettingsFields, settingModel } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'
import SettingsField from './SettingsField.vue'
import SettingControl from './SettingControl.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis } = useSettingsFields(props)

const hideIgnoredFiles = settingModel('explorer.hideIgnoredFiles')
const skipDeleteConfirm = settingModel('general.skipDeleteConfirm')

const confirmBeforeCheckout = settingModel('general.confirmBeforeCheckout')

const HISTORY_SCOPE_ITEMS: { label: string; value: GraphScope }[] = [
  { label: 'All refs', value: 'all' },
  { label: 'Local branches and tags', value: 'local' },
  { label: 'Current branch only', value: 'current' }
]
</script>
