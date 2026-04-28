<template>
  <SettingsSection
    label="Builder"
    description="Preview session limits and Builder Mode behavior."
  >
    <div class="space-y-6">
      <UFormField
        label="Max Concurrent Previews"
        description="Maximum number of live preview sessions. Opening more will transparently sleep the least-recently-active session."
      >
        <UInput
          v-model.number="maxConcurrentPreviews"
          type="number"
          :min="1"
          :max="10"
          class="w-32"
        />
      </UFormField>

      <USeparator class="my-4" />

      <UFormField
        label="Insights Retention Cap"
        description="Maximum events kept in the insights feed. Older events are evicted first (FIFO)."
      >
        <UInput
          v-model.number="insightsRetentionCap"
          type="number"
          :min="100"
          :max="10000"
          :step="100"
          class="w-32"
        />
      </UFormField>

      <UFormField
        label="Default Severity Floor"
        description="Default minimum severity shown in the insights feed."
      >
        <USelect
          v-model="insightsDefaultSeverityFloor"
          :items="severityFloorItems"
          value-key="value"
          class="w-40"
        />
      </UFormField>

      <UFormField
        label="A11y Auto-Rescan on HMR"
        description="Automatically re-run the axe-core accessibility scan after HMR settles."
      >
        <USwitch v-model="insightsA11yAutoRescanOnHmr" />
      </UFormField>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import SettingsSection from './SettingsSection.vue'

const settingsStore = useSettingsStore()

const maxConcurrentPreviews = computed({
  get: () => settingsStore.get('builder.maxConcurrentPreviews') as number,
  set: (v: number) => settingsStore.set('builder.maxConcurrentPreviews', v)
})

const insightsRetentionCap = computed({
  get: () => settingsStore.get('builder.insights.retentionCap') as number,
  set: (v: number) => settingsStore.set('builder.insights.retentionCap', v)
})

const insightsA11yAutoRescanOnHmr = computed({
  get: () => settingsStore.get('builder.insights.a11yAutoRescanOnHmr') as boolean,
  set: (v: boolean) => settingsStore.set('builder.insights.a11yAutoRescanOnHmr', v)
})

const insightsDefaultSeverityFloor = computed({
  get: () => settingsStore.get('builder.insights.defaultSeverityFloor') as string,
  set: (v: string) => settingsStore.set('builder.insights.defaultSeverityFloor', v)
})

const severityFloorItems = [
  { label: 'Info (show all)', value: 'info' },
  { label: 'Warnings & Errors', value: 'warn' },
  { label: 'Errors only', value: 'error' }
]
</script>
