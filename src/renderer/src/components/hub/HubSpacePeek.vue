<template>
  <!-- A selected space card's peek in the Hub's right column (spec-hub H7):
       the strip's hover peek, on the column's card surface. Back (or Esc)
       returns the column to Needs you and Vivi. -->
  <section
    class="flex min-h-0 flex-col overflow-hidden rounded-xl border border-default bg-default"
    :aria-label="`${space.name} peek`"
    @keydown.esc.stop="emit('back')"
  >
    <div class="flex items-center gap-1 px-1.5 pt-1.5">
      <UButton
        label="Back"
        icon="i-lucide-arrow-left"
        color="neutral"
        variant="ghost"
        size="xs"
        @click="emit('back')"
      />
    </div>
    <!-- enterSpace, suspend and close each report their own failures. -->
    <div class="min-h-0 overflow-y-auto">
      <SpacePeek
        :space="space"
        :current="space.id === strip.currentId.value"
        :here="false"
        hint="Double-click the card to switch"
        @open="void strip.enterSpace(space.id)"
        @toggle-pin="strip.togglePin(space.id)"
        @suspend="void strip.suspend(space.id)"
        @close="void strip.close(space.id)"
      />
    </div>
  </section>
</template>

<script setup lang="ts">
import { watch } from 'vue'
import SpacePeek from './SpacePeek.vue'
import { peekBoard, useSpacesStrip, type StripSpace } from '@renderer/composables/useSpacesStrip'

const props = defineProps<{ space: StripSpace }>()
const emit = defineEmits<{ back: [] }>()

const strip = useSpacesStrip()

watch(
  () => props.space.id,
  (id) => peekBoard(id),
  { immediate: true }
)
</script>
