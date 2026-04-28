<template>
  <SettingsSection
    label="Keyboard Shortcuts"
    description="View and customize keyboard bindings."
  >
    <KeyboardShortcutsSettings />
  </SettingsSection>
</template>

<script setup lang="ts">
import KeyboardShortcutsSettings from '@renderer/components/KeyboardShortcutsSettings.vue'
import SettingsSection from './SettingsSection.vue'
</script>
