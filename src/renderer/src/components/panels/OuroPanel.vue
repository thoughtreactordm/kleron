<template>
  <DockviewProviders>
    <div class="h-full w-full overflow-hidden bg-default">
      <!-- Empty scaffold — graph editing lands in LM-13. -->
      <VueFlow
        class="ouro-flow h-full w-full"
        :min-zoom="0.25"
        :max-zoom="2"
        :nodes-draggable="false"
        :nodes-connectable="false"
        :elements-selectable="false"
        fit-view-on-init
      >
        <Background
          :gap="16"
          :size="1"
          pattern-color="var(--ui-border)"
        />
        <MiniMap
          pannable
          zoomable
          mask-color="color-mix(in srgb, var(--ui-bg) 70%, transparent)"
          node-color="var(--ui-bg-elevated)"
          node-stroke-color="var(--ui-border)"
        />
        <Controls position="bottom-left" />
      </VueFlow>
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { VueFlow } from '@vue-flow/core'
import { Background } from '@vue-flow/background'
import { Controls } from '@vue-flow/controls'
import { MiniMap } from '@vue-flow/minimap'
import DockviewProviders from './DockviewProviders.vue'
</script>
