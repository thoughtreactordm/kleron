<template>
  <DockviewProviders>
    <div class="flex h-full min-h-0 flex-col">
      <!-- The tab already says Settings, so the search bar is the header. -->
      <SettingsContent>
        <template #actions>
          <IconButton
            label="Edit as JSON"
            icon="i-tabler-json"
            size="xs"
            variant="ghost"
            color="neutral"
            @click="openSettingsJson()"
          />
          <IconButton
            label="Close"
            icon="i-tabler-x"
            size="xs"
            variant="ghost"
            color="neutral"
            @click="layoutStore.togglePanel('settings')"
          />
        </template>
      </SettingsContent>
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import IconButton from '@renderer/components/shared/IconButton.vue'
import { useLayoutStore } from '@renderer/stores/layout'
import DockviewProviders from './DockviewProviders.vue'
import SettingsContent from '../settings/SettingsContent.vue'
import { notifyError } from '@renderer/utils/notifyError'

const layoutStore = useLayoutStore()

function openSettingsJson(): void {
  window.api.settingsOpenFile().catch((error: unknown) => {
    notifyError({ title: "Couldn't open settings.json", error })
  })
}
</script>
