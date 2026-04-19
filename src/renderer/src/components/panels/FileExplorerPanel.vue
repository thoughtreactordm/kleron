<template>
  <DockviewProviders>
    <div class="panel-body">
      <FileExplorer />
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import DockviewProviders from './DockviewProviders.vue'
import FileExplorer from '../FileExplorer.vue'
</script>

<style scoped>
.panel-body {
  width: 100%;
  height: 100%;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
</style>
