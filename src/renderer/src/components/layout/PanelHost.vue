<template>
  <div class="panel-host">
    <div class="panel-host__main">
      <div v-if="hasLeft" class="panel-host__left">
        <PanelSlot slot-id="left" />
      </div>
      <div class="panel-host__center">
        <PanelSlot slot-id="center" />
      </div>
      <div v-if="hasRight" class="panel-host__right">
        <PanelSlot slot-id="right" />
      </div>
    </div>
    <div
      v-if="hasBottom"
      class="panel-host__bottom"
      :class="{ 'panel-host__bottom--collapsed': isBottomCollapsed }"
    >
      <PanelSlot slot-id="bottom" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useLayoutStore } from '@renderer/stores/layout'
import PanelSlot from './PanelSlot.vue'

const layout = useLayoutStore()

const hasLeft = computed(() => layout.slots.left.panels.length > 0)
const hasRight = computed(() => layout.slots.right.panels.length > 0)
const hasBottom = computed(() => layout.slots.bottom.panels.length > 0)
const isBottomCollapsed = computed(() => layout.slots.bottom.collapsed)
</script>

<style scoped>
.panel-host {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: var(--ui-bg);
}

.panel-host__main {
  display: flex;
  flex: 1;
  min-height: 0;
}

.panel-host__left {
  width: 240px;
  flex-shrink: 0;
  min-height: 0;
}

.panel-host__center {
  flex: 1;
  min-width: 0;
  min-height: 0;
}

.panel-host__right {
  width: 280px;
  flex-shrink: 0;
  min-height: 0;
}

.panel-host__bottom {
  height: 240px;
  flex-shrink: 0;
  transition: height 150ms ease-out;
}

.panel-host__bottom--collapsed {
  height: 2rem; /* tab strip only */
}
</style>
