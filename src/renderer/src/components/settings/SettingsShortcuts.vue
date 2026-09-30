<template>
  <SettingsSection section="shortcuts">
    <KeyboardShortcutsSettings />
  </SettingsSection>
</template>

<script setup lang="ts">
import KeyboardShortcutsSettings from '@renderer/components/KeyboardShortcutsSettings.vue'
import SettingsSection from './SettingsSection.vue'

// The whole section renders on a search match, so the filter is accepted but unused.
defineProps<{
  filter?: Set<string> | null
}>()
</script>
