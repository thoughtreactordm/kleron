<template>
  <div
    class="relative flex h-full shrink-0 border-l border-default"
    :style="{ width: `${activeWidth}px` }"
  >
    <!-- Resize handle: overlaid on the left edge (not an inset flex column) so
         the content spans the full width and the header border meets the panel
         edge instead of leaving a corner gap. -->
    <div
      class="absolute inset-y-0 left-0 z-10 w-1 cursor-col-resize hover:bg-primary/30 active:bg-primary/50 transition-colors"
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
import { computed, onUnmounted, ref } from 'vue'
import { MIN_WIDTH, MAX_WIDTH_ABS, MIN_BOARD_WIDTH } from '@renderer/composables/useKanbanSidePanel'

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

const dragWidth = ref<number | null>(null)
const activeWidth = computed(() => dragWidth.value ?? props.width)

let startX = 0
let startWidth = 0

function clampWidth(px: number): number {
  const maxW = Math.min(MAX_WIDTH_ABS, window.innerWidth - MIN_BOARD_WIDTH)
  return Math.min(maxW, Math.max(MIN_WIDTH, px))
}

function onResizeStart(e: MouseEvent): void {
  e.preventDefault()
  startX = e.clientX
  startWidth = props.width
  dragWidth.value = props.width
  document.addEventListener('mousemove', onResizeMove)
  document.addEventListener('mouseup', onResizeEnd)
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
}

function onResizeMove(e: MouseEvent): void {
  if (dragWidth.value === null) return
  dragWidth.value = clampWidth(startWidth + (startX - e.clientX))
}

function onResizeEnd(): void {
  if (dragWidth.value !== null) {
    emit('update:width', dragWidth.value)
  }
  dragWidth.value = null
  document.removeEventListener('mousemove', onResizeMove)
  document.removeEventListener('mouseup', onResizeEnd)
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
}

onUnmounted(() => {
  if (dragWidth.value !== null) onResizeEnd()
})
</script>
