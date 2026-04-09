<template>
  <!--
    The positioned div whose bounds the WebContentsView will track once the
    mount/CDP card lands. Until then it just renders a slot — Build.vue passes
    in either the empty / unsupported state or a placeholder. The ref is
    exposed so the next card can wire `useBuildCanvasBounds` against it.
  -->
  <div
    ref="canvasEl"
    class="relative flex flex-1 flex-col overflow-hidden bg-default"
    data-build-canvas
  >
    <slot />
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'

const canvasEl = ref<HTMLDivElement | null>(null)

defineExpose({ canvasEl })
</script>
