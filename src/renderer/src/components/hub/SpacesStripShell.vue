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
    <!-- In a space, Familiar stays one drop away. The Hub has it in its right column. -->
    <template
      v-if="!strip.atHub.value && hand.available.value"
      #bottom
    >
      <FamiliarGlyphButton
        :tooltip="`${familiar.name}: drop something here to hand it over`"
        side="right"
        @click="openFamiliarInbox"
      />
    </template>
  </SpacesStrip>
</template>

<script setup lang="ts">
import SpacesStrip from './SpacesStrip.vue'
import FamiliarGlyphButton from './FamiliarGlyphButton.vue'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { useHandToFamiliar } from '@renderer/composables/useHandToFamiliar'
import { openFamiliarInbox } from '@renderer/composables/useFamiliarCommands'
import { useFamiliarStore } from '@renderer/stores/familiar'

// The strip on the shared Spaces state: in a space, and as the Hub's folded column.
const strip = useSpacesStrip()
const hand = useHandToFamiliar()
const familiar = useFamiliarStore()
</script>
