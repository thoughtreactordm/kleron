<template>
  <SpacesStrip
    id="spaces-strip"
    :spaces="strip.spaces.value"
    :current-id="strip.atHub.value ? null : strip.currentId.value"
    :at-hub="strip.atHub.value"
    @hub="strip.goHub"
    @close="strip.open.value = false"
    @select="strip.enterSpace"
    @toggle-pin="strip.togglePin"
    @suspend="strip.suspend"
    @close-space="strip.close"
  >
    <!-- The squad's tiles, apart from the spaces (spec-familiar-squad R24). -->
    <template #bottom>
      <FamiliarTiles>
        <div
          class="fx-divider-h my-0.5 w-6 border-t border-default"
          aria-hidden="true"
        />
      </FamiliarTiles>
    </template>
  </SpacesStrip>
</template>

<script setup lang="ts">
import SpacesStrip from './SpacesStrip.vue'
import FamiliarTiles from './FamiliarTiles.vue'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'

// The strip on the shared Spaces state: in a space, and as the Hub's folded column.
const strip = useSpacesStrip()
</script>
