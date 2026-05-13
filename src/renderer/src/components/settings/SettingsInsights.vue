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

      <div v-show="vis('insights.console.showTimestamps') || vis('insights.console.preserveLog')">
        <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">Console</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('insights.console.showTimestamps')"
            label="Show Timestamps"
            description="Show timestamps on console entries."
          >
            <USwitch v-model="showTimestamps" />
          </UFormField>

          <UFormField
            v-show="vis('insights.console.preserveLog')"
            label="Preserve Log"
            description="Keep console entries across page navigations."
          >
            <USwitch v-model="consolePreserveLog" />
          </UFormField>
        </div>
      </div>

      <div v-show="vis('insights.network.preserveLog')">
        <p class="text-xs font-semibold uppercase tracking-widest text-muted mb-4">Network</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('insights.network.preserveLog')"
            label="Preserve Log"
            description="Keep network entries across page navigations."
          >
            <USwitch v-model="networkPreserveLog" />
          </UFormField>
        </div>
      </div>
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

const showTimestamps = computed({
  get: () => settingsStore.get('insights.console.showTimestamps') as boolean,
  set: (v: boolean) => settingsStore.set('insights.console.showTimestamps', v)
})

const consolePreserveLog = computed({
  get: () => settingsStore.get('insights.console.preserveLog') as boolean,
  set: (v: boolean) => settingsStore.set('insights.console.preserveLog', v)
})

const networkPreserveLog = computed({
  get: () => settingsStore.get('insights.network.preserveLog') as boolean,
  set: (v: boolean) => settingsStore.set('insights.network.preserveLog', v)
})
</script>
