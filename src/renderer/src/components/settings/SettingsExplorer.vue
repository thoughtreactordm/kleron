<template>
  <SettingsSection
    label="Explorer"
    description="File Explorer tree behavior."
  >
    <div class="space-y-6">
      <UFormField
        v-show="vis('explorer.hideIgnoredFiles')"
        label="Hide ignored files"
        description="Drop git-ignored files and folders from the tree entirely. When off, ignored entries stay visible but dimmed."
      >
        <USwitch v-model="hideIgnoredFiles" />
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

const hideIgnoredFiles = computed({
  get: () => settingsStore.get('explorer.hideIgnoredFiles') as boolean,
  set: (v: boolean) => settingsStore.set('explorer.hideIgnoredFiles', v)
})
</script>
