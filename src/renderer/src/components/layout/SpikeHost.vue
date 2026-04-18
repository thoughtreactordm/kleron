<template>
  <div class="spike-host dockview-theme-dark">
    <DockviewVue class="spike-dock" :disable-floating-groups="false" @ready="onReady">
      <template #explorerPanel>
        <SpikePanelBody
          label="Explorer"
          hint="Drag this tab into another slot to verify cross-slot docking."
        />
      </template>
      <template #chatPanel>
        <SpikePanelBody label="Chat" hint="This would be the always-on center panel in M1 WS-C." />
      </template>
      <template #terminalPanel>
        <SpikePanelBody
          label="Terminal"
          hint="Right slot. Timeline is stacked as a second tab — click the tab header."
        />
      </template>
      <template #timelinePanel>
        <SpikePanelBody
          label="Timeline"
          hint="Second tab in the right slot — demonstrates tab stacking."
        />
      </template>
    </DockviewVue>
  </div>
</template>

<script setup lang="ts">
import { DockviewVue } from 'dockview-vue'
import type { DockviewReadyEvent } from 'dockview-core'
import SpikePanelBody from './SpikePanelBody.vue'

function onReady(event: DockviewReadyEvent): void {
  const { api } = event

  api.addPanel({
    id: 'explorer',
    component: 'explorerPanel',
    title: 'Explorer'
  })

  api.addPanel({
    id: 'chat',
    component: 'chatPanel',
    title: 'Chat',
    position: { direction: 'right', referencePanel: 'explorer' }
  })

  api.addPanel({
    id: 'terminal',
    component: 'terminalPanel',
    title: 'Terminal',
    position: { direction: 'right', referencePanel: 'chat' }
  })

  api.addPanel({
    id: 'timeline',
    component: 'timelinePanel',
    title: 'Timeline',
    position: { referencePanel: 'terminal' },
    inactive: true
  })
}
</script>

<style>
@import 'dockview-vue/dist/styles/dockview.css';
</style>

<style scoped>
.spike-host {
  width: 100%;
  height: 100%;
  display: flex;
  flex: 1;
  min-height: 0;
  background: #0f0f10;
}

.spike-dock {
  flex: 1;
  min-height: 0;
  width: 100%;
}
</style>
