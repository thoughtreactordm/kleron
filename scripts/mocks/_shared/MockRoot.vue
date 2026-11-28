<template>
  <!-- UApp provides tooltips, toasts and overlays, as App.vue does. -->
  <UApp>
    <component :is="root" />
  </UApp>
</template>

<script setup lang="ts">
import type { Component } from 'vue'
defineProps<{ root: Component }>()
</script>
