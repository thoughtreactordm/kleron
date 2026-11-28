<template>
  <DockviewProviders>
    <div
      class="flex size-full flex-col overflow-hidden"
      data-panel-body
    >
      <AgentsPanel />
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import DockviewProviders from './DockviewProviders.vue'
import AgentsPanel from './AgentsPanel.vue'
</script>
