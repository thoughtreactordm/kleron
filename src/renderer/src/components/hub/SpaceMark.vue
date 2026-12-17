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
  <!-- The monogram stands in for an icon, so it is drawn as generated content:
       with a text node it would count as the tile's visible label, which the
       space's full name (the button's aria-label) never starts with. -->
  <span
    v-else
    class="shrink-0 text-center font-semibold tracking-wide before:content-[attr(data-monogram)]"
    :data-monogram="monogram(space.name)"
    aria-hidden="true"
  />
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { monogram, svgMask, type StripSpace } from '@renderer/composables/useSpacesStrip'

const props = withDefaults(defineProps<{ space: StripSpace; size?: 'sm' | 'md' | 'lg' }>(), {
  size: 'md'
})

const mask = computed(() => svgMask(props.space.icon))
const sizeClass = computed(() =>
  props.size === 'sm' ? 'size-4' : props.size === 'lg' ? 'size-7' : 'size-6'
)
</script>
