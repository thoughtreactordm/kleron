<template>
  <SettingsSection
    label="Insights"
    description="Configure the Insights dev-tools panel."
  >
    <div class="space-y-8">
      <UFormField
        v-show="vis('insights.defaultTab')"
        label="Default Tab"
        description="Which tab opens by default in the Insights panel."
      >
        <USelect
          v-model="defaultTab"
          :items="['console', 'network', 'storage']"
          class="w-48"
        />
      </UFormField>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import type { InsightsTab } from '@renderer/stores/insightsFeed'
import SettingsSection from './SettingsSection.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const vis = (id: string): boolean => !props.filter || props.filter.has(id)

const settingsStore = useSettingsStore()

const defaultTab = computed({
  get: () => settingsStore.get('insights.defaultTab') as InsightsTab,
  set: (v: InsightsTab) => settingsStore.set('insights.defaultTab', v)
})
</script>
