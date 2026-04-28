<template>
  <SettingsSection
    label="General"
    description="App-wide preferences and defaults."
  >
    <div class="space-y-6">
      <UFormField
        label="Skip delete confirmation"
        description="When enabled, files are deleted immediately without a confirmation dialog."
      >
        <USwitch v-model="skipDeleteConfirm" />
      </UFormField>

      <UFormField
        label="Confirm before checkout"
        description="Show a warning before switching branches when the working directory has uncommitted changes."
      >
        <USwitch v-model="confirmBeforeCheckout" />
      </UFormField>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import SettingsSection from './SettingsSection.vue'

const settingsStore = useSettingsStore()

const skipDeleteConfirm = computed({
  get: () => settingsStore.get('general.skipDeleteConfirm'),
  set: (v: boolean) => settingsStore.set('general.skipDeleteConfirm', v)
})

const confirmBeforeCheckout = computed({
  get: () => settingsStore.get('general.confirmBeforeCheckout'),
  set: (v: boolean) => settingsStore.set('general.confirmBeforeCheckout', v)
})
</script>
