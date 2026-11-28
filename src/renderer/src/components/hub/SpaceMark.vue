<template>
  <!-- The project's own app icon when it has one, the monogram otherwise. An
       SVG icon is drawn as a mask in the current text colour, so it follows
       the theme; a raster icon keeps its own colours. -->
  <span
    v-if="mask"
    class="shrink-0 bg-current"
    :class="sizeClass"
    :style="{
      maskImage: mask,
      maskSize: 'contain',
      maskRepeat: 'no-repeat',
      maskPosition: 'center'
    }"
    aria-hidden="true"
  />
  <img
    v-else-if="space.icon"
    :src="space.icon"
    alt=""
    class="shrink-0 object-contain"
    :class="[sizeClass, !space.live && 'opacity-50 grayscale']"
  />
  <span
    v-else
    class="shrink-0 text-center font-semibold tracking-wide"
    aria-hidden="true"
    >{{ monogram(space.name) }}</span
  >
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { monogram, svgMask, type StripSpace } from '@renderer/composables/useSpacesStrip'

const props = withDefaults(defineProps<{ space: StripSpace; size?: 'sm' | 'md' }>(), {
  size: 'md'
})

const mask = computed(() => svgMask(props.space.icon))
const sizeClass = computed(() => (props.size === 'sm' ? 'size-4' : 'size-6'))
</script>
