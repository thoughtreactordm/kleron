<template>
  <USlideover
    v-model:open="settingsNavigation.isOpen"
    title="Settings"
    close
    :ui="{
      content: 'w-full max-w-[920px]',
      close:
        'top-4 end-auto -left-12 bg-default ring ring-default shadow-sm [-webkit-app-region:no-drag]',
      body: '!p-0 flex flex-col overflow-hidden'
    }"
  >
    <template #body>
      <SettingsContent />
    </template>
  </USlideover>
</template>

<script setup lang="ts">
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'
import SettingsContent from './SettingsContent.vue'

const settingsNavigation = useSettingsNavigationStore()
</script>
