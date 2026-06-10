<template>
  <DockviewProviders>
    <div class="flex h-full min-h-0 flex-col">
      <!-- Header -->
      <PanelHeader title="Settings">
        <template #actions>
          <UTooltip text="Edit as JSON">
            <UButton
              icon="i-lucide-file-json"
              size="xs"
              variant="ghost"
              color="neutral"
              @click="openSettingsJson()"
            />
          </UTooltip>
          <UTooltip text="Close">
            <UButton
              icon="i-lucide-x"
              size="xs"
              variant="ghost"
              color="neutral"
              @click="layoutStore.togglePanel('settings')"
            />
          </UTooltip>
        </template>
      </PanelHeader>

      <SettingsContent />
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { useLayoutStore } from '@renderer/stores/layout'
import DockviewProviders from './DockviewProviders.vue'
import PanelHeader from './_shared/PanelHeader.vue'
import SettingsContent from '../settings/SettingsContent.vue'

const layoutStore = useLayoutStore()

function openSettingsJson(): void {
  window.api.settingsOpenFile()
}
</script>
