<template>
  <DockviewProviders>
    <div class="panel-body">
      <TimelinePanel />
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import DockviewProviders from './DockviewProviders.vue'
import TimelinePanel from '../timeline/TimelinePanel.vue'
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
