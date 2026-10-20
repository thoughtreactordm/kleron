<template>
  <div class="flex items-center gap-0.5">
    <WidgetSlot
      v-for="widget in gadgets"
      :key="widget.manifest.id"
      :widget="widget"
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { widgetHasGadgetSurface } from '@shared/widgets'
import { useWidgetStore } from '@renderer/stores/widgets'
import WidgetSlot from './WidgetSlot.vue'

const widgetStore = useWidgetStore()

// A panel-only widget (`surfaces: ['panel']`) has no bottom-bar trigger.
const gadgets = computed(() =>
  widgetStore.activeWidgets.filter((w) => widgetHasGadgetSurface(w.manifest))
)
</script>
