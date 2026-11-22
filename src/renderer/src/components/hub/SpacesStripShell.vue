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
    <template
      v-if="squadOn && threads.roster.value.length"
      #bottom
    >
      <div
        class="my-0.5 w-5 border-t border-default"
        aria-hidden="true"
      />
      <div
        class="flex flex-col items-center gap-1.5"
        aria-label="Familiars"
        role="group"
      >
        <FamiliarTile
          v-for="familiar in threads.roster.value"
          :key="familiar.id"
          :familiar="familiar"
        />
      </div>
    </template>
  </SpacesStrip>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue'
import SpacesStrip from './SpacesStrip.vue'
import FamiliarTile from './FamiliarTile.vue'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'

// The strip on the shared Spaces state: in a space, and as the Hub's folded column.
const strip = useSpacesStrip()
const threads = useSquadThreads()
const settings = useSettingsStore()
const squadStatus = useSquadStatusStore()

const squadOn = computed(() => !!settings.get('familiar.enabled'))
watch(
  squadOn,
  (on) => {
    if (on) squadStatus.ensureLoaded()
  },
  { immediate: true }
)
</script>
