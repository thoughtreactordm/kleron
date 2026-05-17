<template>
  <SettingsSection
    label="Git"
    description="Version control panel behavior and history graph defaults."
  >
    <div class="space-y-6">
      <UFormField
        v-show="vis('git.history.maxCommits')"
        label="Max history commits"
        description="Maximum number of commits loaded into the history graph (50–1000)."
      >
        <UInput
          v-model.number="maxCommits"
          type="number"
          :min="50"
          :max="1000"
          :step="50"
          class="w-32"
        />
      </UFormField>

      <UFormField
        v-show="vis('git.history.scope')"
        label="Default history scope"
        description="Initial filter for the history graph. All shows every ref, Current shows only the active branch's ancestry, Local hides remote-only commits."
      >
        <USelect
          v-model="historyScope"
          :items="scopeItems"
          value-key="value"
          class="w-48"
        />
      </UFormField>

      <UFormField
        v-show="vis('git.history.showRemoteRefs')"
        label="Show remote-tracking refs"
        description="Render origin/* branch pills on commits. Lanes themselves still appear when this is off."
      >
        <USwitch v-model="showRemoteRefs" />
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

const scopeItems = [
  { label: 'All branches', value: 'all' },
  { label: 'Current branch only', value: 'current' },
  { label: 'Local branches', value: 'local' }
]

const maxCommits = computed({
  get: () => settingsStore.get('git.history.maxCommits') as number,
  set: (v: number) => settingsStore.set('git.history.maxCommits', v)
})

const historyScope = computed({
  get: () => settingsStore.get('git.history.scope') as 'all' | 'current' | 'local',
  set: (v: 'all' | 'current' | 'local') => settingsStore.set('git.history.scope', v)
})

const showRemoteRefs = computed({
  get: () => settingsStore.get('git.history.showRemoteRefs') as boolean,
  set: (v: boolean) => settingsStore.set('git.history.showRemoteRefs', v)
})
</script>
