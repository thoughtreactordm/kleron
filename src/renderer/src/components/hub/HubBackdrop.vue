<template>
  <!-- Pure backdrop: the Hub's geometric mark at the two corners. It carries
       no content and fades out with a slight scale when a space opens so
       entering a space feels like stepping into it. -->
  <div
    ref="containerRef"
    class="pointer-events-none overflow-hidden bg-canvas"
    aria-hidden="true"
  >
    <div
      class="absolute inset-0 transition-[opacity,scale] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:scale-100 motion-reduce:transition-opacity"
      :class="present ? 'scale-100 opacity-100' : 'scale-110 opacity-0'"
    >
      <canvas
        v-if="backdropStyle === 'halftone'"
        ref="canvasRef"
        class="block h-full w-full"
      />
      <template v-else-if="backdropStyle === 'static'">
        <Logo
          class="absolute -top-[18%] -left-[8%] h-[72vh] w-auto -rotate-[17.5deg] text-secondary opacity-[0.04]"
        />
        <Logo
          class="absolute -right-[8%] -bottom-[18%] h-[92vh] w-auto -rotate-[17.5deg] text-primary opacity-[0.04]"
        />
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { currentTheme, resolvedColorMode } from '@renderer/composables/useThemeSync'
import { useSettingsStore } from '@renderer/stores/settings'
import Logo from '../layout/Logo.vue'
import {
  buildHexSites,
  getLogoSampler,
  renderHalftoneFrame,
  resolveHalftonePalette,
  type HalftonePointer,
  type HalftoneSite
} from './hubHalftone'

const props = defineProps<{ present: boolean }>()

const EXIT_TRANSITION_MS = 520
const STATIC_PREVIEW_TIME = 1.8

const settingsStore = useSettingsStore()
const backdropStyle = computed(() => settingsStore.get('appearance.hubBackdrop'))
const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
const palette = computed(() =>
  resolveHalftonePalette(currentTheme.value.resolved.tokens, resolvedColorMode.value === 'light')
)

const containerRef = ref<HTMLElement | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)

let sites: HalftoneSite[] = []
let width = 0
let height = 0
let dpr = 1
let animTime = STATIC_PREVIEW_TIME
let lastTs = 0
let rafId: number | null = null
let exitTimer: ReturnType<typeof setTimeout> | null = null
let pointerAttached = false
let resizeObserver: ResizeObserver | null = null

const pointer: HalftonePointer = { x: -9999, y: -9999, active: false }
const smoothedPointer: HalftonePointer = { x: -9999, y: -9999, active: false }

function getContext(): CanvasRenderingContext2D | null {
  const canvas = canvasRef.value
  if (!canvas) return null
  try {
    return canvas.getContext('2d')
  } catch {
    // jsdom without canvas package throws on getContext; skip drawing cleanly.
    return null
  }
}

function drawFrame(time: number, ptr: HalftonePointer): void {
  if (backdropStyle.value !== 'halftone' || width <= 0 || height <= 0) return
  const ctx = getContext()
  if (!ctx) return
  renderHalftoneFrame(ctx, sites, width, height, dpr, time, palette.value, ptr)
}

function syncSize(): void {
  const el = containerRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  width = Math.max(0, rect.width)
  height = Math.max(0, rect.height)
  dpr = Math.min(window.devicePixelRatio || 1, 2)

  const canvas = canvasRef.value
  if (canvas) {
    canvas.width = Math.max(1, Math.floor(width * dpr))
    canvas.height = Math.max(1, Math.floor(height * dpr))
  }

  const sampler = getLogoSampler()
  sites = sampler && width > 0 && height > 0 ? buildHexSites(width, height, sampler) : []
}

function onPointerMove(e: PointerEvent): void {
  const el = containerRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const lx = e.clientX - rect.left
  const ly = e.clientY - rect.top
  pointer.x = lx
  pointer.y = ly
  if (!pointer.active) {
    smoothedPointer.x = lx
    smoothedPointer.y = ly
  }
  pointer.active = true
  smoothedPointer.active = true
}

function onPointerLeave(): void {
  pointer.active = false
  smoothedPointer.active = false
}

function attachPointer(): void {
  if (pointerAttached) return
  window.addEventListener('pointermove', onPointerMove, { passive: true })
  document.documentElement.addEventListener('pointerleave', onPointerLeave)
  pointerAttached = true
}

function detachPointer(): void {
  if (!pointerAttached) return
  window.removeEventListener('pointermove', onPointerMove)
  document.documentElement.removeEventListener('pointerleave', onPointerLeave)
  pointerAttached = false
  pointer.active = false
  smoothedPointer.active = false
}

function stopLoop(): void {
  if (rafId !== null) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
  detachPointer()
}

function clearExitTimer(): void {
  if (exitTimer !== null) {
    clearTimeout(exitTimer)
    exitTimer = null
  }
}

function step(ts: number): void {
  rafId = null
  if (backdropStyle.value !== 'halftone' || reducedMotion.value || document.hidden) {
    return
  }

  const dt = lastTs > 0 ? Math.min(0.05, Math.max(0.001, (ts - lastTs) * 0.001)) : 0.016
  lastTs = ts
  animTime += dt

  if (pointer.active) {
    const blend = 1 - Math.exp(-dt * 14)
    smoothedPointer.x += (pointer.x - smoothedPointer.x) * blend
    smoothedPointer.y += (pointer.y - smoothedPointer.y) * blend
  }

  drawFrame(animTime, smoothedPointer)
  rafId = requestAnimationFrame(step)
}

function startLoop(): void {
  if (rafId !== null || document.hidden || reducedMotion.value) return
  attachPointer()
  lastTs = 0
  rafId = requestAnimationFrame(step)
}

function syncLifecycle(): void {
  clearExitTimer()
  if (backdropStyle.value !== 'halftone') {
    stopLoop()
    return
  }

  if (reducedMotion.value) {
    stopLoop()
    if (props.present) drawFrame(STATIC_PREVIEW_TIME, { x: 0, y: 0, active: false })
    return
  }

  if (props.present) {
    if (document.hidden) {
      stopLoop()
      return
    }
    startLoop()
    return
  }

  // Keep animating during the 500ms CSS exit fade/scale, then pause to 0% idle.
  if (rafId !== null) {
    exitTimer = setTimeout(() => {
      exitTimer = null
      stopLoop()
    }, EXIT_TRANSITION_MS)
  }
}

function onVisibilityChange(): void {
  if (document.hidden) {
    stopLoop()
  } else if (props.present && backdropStyle.value === 'halftone' && !reducedMotion.value) {
    startLoop()
  }
}

onMounted(() => {
  syncSize()
  if (typeof ResizeObserver !== 'undefined' && containerRef.value) {
    resizeObserver = new ResizeObserver(() => {
      syncSize()
      if (backdropStyle.value === 'halftone' && (reducedMotion.value || props.present)) {
        drawFrame(
          reducedMotion.value ? STATIC_PREVIEW_TIME : animTime,
          reducedMotion.value ? { x: 0, y: 0, active: false } : smoothedPointer
        )
      }
    })
    resizeObserver.observe(containerRef.value)
  }
  document.addEventListener('visibilitychange', onVisibilityChange)
  syncLifecycle()
})

watch([backdropStyle, () => props.present, reducedMotion], async ([style]) => {
  if (style === 'halftone') {
    await nextTick()
    syncSize()
  }
  syncLifecycle()
})

watch(palette, () => {
  if (backdropStyle.value === 'halftone' && props.present) {
    drawFrame(
      reducedMotion.value ? STATIC_PREVIEW_TIME : animTime,
      reducedMotion.value ? { x: 0, y: 0, active: false } : smoothedPointer
    )
  }
})

onBeforeUnmount(() => {
  clearExitTimer()
  stopLoop()
  resizeObserver?.disconnect()
  resizeObserver = null
  document.removeEventListener('visibilitychange', onVisibilityChange)
})
</script>
