<template>
  <SettingsSection
    label="Startup"
    description="App launch behavior and welcome screen."
  >
    <div class="space-y-6">
      <UFormField
        v-show="vis('startup.reopenLastProject')"
        label="Reopen last project on startup"
        description="When enabled, the last opened project reopens automatically on app launch."
      >
        <USwitch v-model="reopenLastProject" />
      </UFormField>
      <UFormField
        v-show="vis('startup.openTimeline')"
        label="Open Timeline on project open"
        description="Automatically open the Timeline panel whenever a project is opened."
      >
        <USwitch v-model="openTimeline" />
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

const reopenLastProject = computed({
  get: () => settingsStore.get('startup.reopenLastProject'),
  set: (v: boolean) => settingsStore.set('startup.reopenLastProject', v)
})

const openTimeline = computed({
  get: () => settingsStore.get('startup.openTimeline'),
  set: (v: boolean) => settingsStore.set('startup.openTimeline', v)
})
</script>
