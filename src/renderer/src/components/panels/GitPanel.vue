<template>
  <DockviewProviders>
    <div
      class="flex size-full flex-col overflow-hidden"
      data-panel-body
    >
      <VersionControl />
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import DockviewProviders from './DockviewProviders.vue'
import VersionControl from './git/VersionControlView.vue'
</script>
