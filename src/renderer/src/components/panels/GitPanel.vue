<template>
  <div class="panel-body">
    <VersionControl />
  </div>
</template>

<script setup lang="ts">
import VersionControl from '../../views/VersionControl.vue'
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
