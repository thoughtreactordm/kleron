<template>
  <USlideover
    v-model:open="settingsNavigation.isOpen"
    title="Settings"
    close
    :ui="{
      // `sm:` so it beats Nuxt UI's right-side `sm:max-w-md`, which capped Settings at 448px.
      content: 'w-full sm:max-w-[920px]',
      close:
        'top-4 end-auto -left-12 bg-default ring ring-default shadow-sm [-webkit-app-region:no-drag] max-[967px]:hidden',
      body: '!p-0 flex flex-col overflow-hidden'
    }"
  >
    <!-- Below ~968px the slideover goes full-width and the floating outside-edge
         close button is clipped off-screen — fall back to an inline close in the
         header next to the title. Kept on the left (next to the label), away from
         the top-right window-controls overlay which would render over it. -->
    <template #actions>
      <UButton
        icon="i-lucide-x"
        variant="ghost"
        color="neutral"
        size="sm"
        aria-label="Close settings"
        class="min-[968px]:hidden [-webkit-app-region:no-drag]"
        @click="settingsNavigation.close()"
      />
    </template>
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
