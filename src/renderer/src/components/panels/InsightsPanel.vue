<template>
  <DockviewProviders>
    <InsightsContent
      mode="panel"
      :hide-host-controls="inPopout"
      :space-id="spaceGrid?.spaceId ?? null"
      @dock="onDockInBrowser"
    />
  </DockviewProviders>
</template>

<script setup lang="ts">
import { onMounted } from 'vue'
import DockviewProviders from './DockviewProviders.vue'
import InsightsContent from './insights/InsightsContent.vue'
import { useInsightsFeedStore } from '@renderer/stores/insightsFeed'
import { useInsightsHost } from '@renderer/composables/useInsightsHost'
import { useSpaceGrid } from '@renderer/composables/spaceGrids'

const spaceGrid = useSpaceGrid()
const inPopout = spaceGrid === null
const feedStore = useInsightsFeedStore()
const insightsHost = useInsightsHost()

// Enforce mutual exclusion whenever standalone Insights mounts through any path
// (Panel Picker, TopMenu, shortcut, saved layout, or Designer preset).
onMounted(() => {
  if (spaceGrid) {
    feedStore.onStandalonePanelOpened(spaceGrid.spaceId)
  }
})

function onDockInBrowser(): void {
  insightsHost.dockInBrowser({ spaceId: spaceGrid?.spaceId ?? null })
}
</script>
