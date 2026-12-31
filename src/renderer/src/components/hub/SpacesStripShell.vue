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
    <!-- Hub Vault + the squad's tiles, apart from the spaces. -->
    <template #bottom>
      <div class="flex flex-col items-center gap-1.5">
        <div
          class="fx-divider-h my-0.5 w-6 border-t border-default"
          aria-hidden="true"
        />
        <VaultStripTile :at-hub="strip.atHub.value" />
        <FamiliarTiles>
          <div
            class="fx-divider-h my-0.5 w-6 border-t border-default"
            aria-hidden="true"
          />
        </FamiliarTiles>
      </div>
    </template>
  </SpacesStrip>
</template>

<script setup lang="ts">
import SpacesStrip from './SpacesStrip.vue'
import FamiliarTiles from './FamiliarTiles.vue'
import VaultStripTile from './VaultStripTile.vue'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'

// The strip on the shared Spaces state: in a space, and as the Hub's folded column.
const strip = useSpacesStrip()
</script>
