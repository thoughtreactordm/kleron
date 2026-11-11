<template>
  <DockviewProviders>
    <div
      class="flex size-full flex-col overflow-hidden"
      data-panel-body
    >
      <FileExplorer />
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import DockviewProviders from './DockviewProviders.vue'
import FileExplorer from '../FileExplorer.vue'
</script>
