<template>
  <div class="flex items-center gap-0.5">
    <WidgetSlot
      v-for="widget in widgetStore.activeWidgets"
      :key="widget.manifest.id"
      :widget="widget"
    />
  </div>
</template>

<script setup lang="ts">
import { useWidgetStore } from '@renderer/stores/widgets'
import WidgetSlot from './WidgetSlot.vue'

const widgetStore = useWidgetStore()
</script>
