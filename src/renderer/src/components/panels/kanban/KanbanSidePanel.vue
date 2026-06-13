<template>
  <div
    ref="containerRef"
    class="flex h-full shrink-0 border-l border-default"
    :style="{ width: `${width}px` }"
  >
    <!-- Resize handle -->
    <div
      class="w-1 shrink-0 cursor-col-resize hover:bg-primary/30 active:bg-primary/50 transition-colors"
      @mousedown="onResizeStart"
    />

    <!-- Panel content -->
    <div class="flex flex-1 min-w-0 flex-col overflow-hidden">
      <!-- Header -->
      <div class="flex items-center justify-between px-3 py-2 border-b border-default shrink-0">
        <span class="type-panel-title text-muted truncate">
          <slot name="title">{{ title }}</slot>
        </span>
        <UButton
          icon="i-lucide-x"
          variant="ghost"
          color="neutral"
          size="xs"
          aria-label="Close panel"
          @click="emit('close')"
        />
      </div>

      <!-- Body -->
      <div class="flex-1 min-h-0 overflow-y-auto">
        <slot />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { MIN_WIDTH, MAX_WIDTH_ABS, MAX_WIDTH_RATIO } from '@renderer/composables/useKanbanSidePanel'

const props = withDefaults(
  defineProps<{
    title?: string
    width: number
  }>(),
  { title: '' }
)

const emit = defineEmits<{
  close: []
  'update:width': [width: number]
}>()

const containerRef = ref<HTMLElement | null>(null)

let resizing = false
let startX = 0
let startWidth = 0

function clampWidth(px: number): number {
  const maxW = Math.min(MAX_WIDTH_ABS, window.innerWidth * MAX_WIDTH_RATIO)
  return Math.min(maxW, Math.max(MIN_WIDTH, px))
}

function onResizeStart(e: MouseEvent): void {
  e.preventDefault()
  resizing = true
  startX = e.clientX
  startWidth = props.width
  document.addEventListener('mousemove', onResizeMove)
  document.addEventListener('mouseup', onResizeEnd)
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
}

function onResizeMove(e: MouseEvent): void {
  if (!resizing) return
  const delta = startX - e.clientX
  emit('update:width', clampWidth(startWidth + delta))
}

function onResizeEnd(): void {
  resizing = false
  document.removeEventListener('mousemove', onResizeMove)
  document.removeEventListener('mouseup', onResizeEnd)
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
}

onUnmounted(() => {
  if (resizing) onResizeEnd()
})
</script>
