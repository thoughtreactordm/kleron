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

      <!-- A mode reset to unset while a project is open still gates Settings (WS24-5). -->
      <PanelEmpty
        v-if="settingsStore.mode === 'unset'"
        icon="i-lucide-sparkles"
        title="Choose your experience mode first"
        description="Settings unlock once you pick Lite, Nimble or Advanced."
      >
        <template #action>
          <UButton
            label="Choose mode"
            icon="i-lucide-arrow-right"
            @click="onboarding.requireMode()"
          />
        </template>
      </PanelEmpty>
      <SettingsContent v-else />
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { useLayoutStore } from '@renderer/stores/layout'
import { useOnboardingStore } from '@renderer/stores/onboarding'
import { useSettingsStore } from '@renderer/stores/settings'
import DockviewProviders from './DockviewProviders.vue'
import PanelHeader from './_shared/PanelHeader.vue'
import PanelEmpty from './_shared/PanelEmpty.vue'
import SettingsContent from '../settings/SettingsContent.vue'

const layoutStore = useLayoutStore()
const onboarding = useOnboardingStore()
const settingsStore = useSettingsStore()

function openSettingsJson(): void {
  window.api.settingsOpenFile()
}
</script>
