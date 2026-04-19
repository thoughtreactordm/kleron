<template>
  <DockviewProviders>
    <div class="panel-body">
      <TerminalPaneGroup />
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import DockviewProviders from './DockviewProviders.vue'
import TerminalPaneGroup from '../TerminalPaneGroup.vue'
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
