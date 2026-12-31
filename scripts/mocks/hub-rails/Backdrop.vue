<template>
  <canvas
    ref="canvas"
    aria-hidden="true"
    class="pointer-events-none absolute inset-0 size-full"
  />
</template>
<script setup lang="ts">
import { ref } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { DEFAULT_THEME_ID, selectTheme } from '@shared/theme'
import {
  buildHexSites,
  getLogoSampler,
  resolveHalftonePalette,
  renderHalftoneFrame
} from '@renderer/components/hub/hubHalftone'
const canvas = ref<HTMLCanvasElement>()
const palette = resolveHalftonePalette(
  selectTheme({ themeId: DEFAULT_THEME_ID, mode: 'dark' }).resolved.tokens,
  false
)
useResizeObserver(canvas, ([entry]) => {
  const el = canvas.value
  const context = el?.getContext('2d')
  const sampler = getLogoSampler()
  if (!context || !el || !sampler) return
  const { width, height } = entry.contentRect
  const scale = Math.min(devicePixelRatio, 2)
  el.width = width * scale
  el.height = height * scale
  renderHalftoneFrame(
    context,
    buildHexSites(width, height, sampler),
    width,
    height,
    scale,
    1.8,
    palette,
    { x: 0, y: 0, active: false }
  )
})
</script>
