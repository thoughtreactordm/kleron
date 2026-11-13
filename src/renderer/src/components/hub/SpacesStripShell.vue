<template>
  <SpacesStrip
    id="spaces-strip"
    :spaces="strip.spaces.value"
    :current-id="strip.atHub.value ? null : strip.currentId.value"
    :at-hub="strip.atHub.value"
    @hub="strip.goHub"
    @close="strip.open.value = false"
    @select="strip.enterSpace"
    @suspend="strip.suspend"
    @toggle-pin="strip.togglePin"
  >
    <template #bottom>
      <SpacesProofMenu />
    </template>
  </SpacesStrip>
</template>

<script setup lang="ts">
import SpacesStrip from './SpacesStrip.vue'
import SpacesProofMenu from './SpacesProofMenu.vue'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'

// WS35 proof: wires the mock spaces state into the strip.
const strip = useSpacesStrip()
</script>
