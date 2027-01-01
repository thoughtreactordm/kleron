<template>
  <!-- Drag handles on the free edges (top, free horizontal side, and their corner) for floating
       popovers driven by usePopoverResize. -->
  <div
    role="separator"
    aria-orientation="horizontal"
    :aria-label="`Resize ${label} height`"
    title="Drag to resize · double-click to reset"
    data-popover-resize="top"
    class="group/resize absolute inset-x-3 top-0 z-20 h-1.5 cursor-ns-resize"
    @pointerdown="emit('resizeStart', 'top', $event)"
    @dblclick="emit('reset')"
  >
    <div
      class="mx-auto mt-0.5 h-0.5 w-10 rounded-full bg-primary/0 transition-colors group-hover/resize:bg-primary/50"
    />
  </div>
  <div
    role="separator"
    aria-orientation="vertical"
    :aria-label="`Resize ${label} width`"
    title="Drag to resize · double-click to reset"
    :data-popover-resize="horizontalEdge"
    class="group/resize absolute inset-y-3 z-20 flex w-1.5 cursor-ew-resize items-center"
    :class="horizontalEdge === 'left' ? 'left-0' : 'right-0'"
    @pointerdown="emit('resizeStart', horizontalEdge, $event)"
    @dblclick="emit('reset')"
  >
    <div
      class="h-10 w-0.5 rounded-full bg-primary/0 transition-colors group-hover/resize:bg-primary/50"
      :class="horizontalEdge === 'left' ? 'ms-0.5' : 'me-0.5 ms-auto'"
    />
  </div>
  <div
    role="separator"
    :aria-label="`Resize ${label}`"
    title="Drag to resize · double-click to reset"
    :data-popover-resize="cornerEdge"
    class="group/resize absolute top-0 z-20 size-3"
    :class="horizontalEdge === 'left' ? 'left-0 cursor-nwse-resize' : 'right-0 cursor-nesw-resize'"
    @pointerdown="emit('resizeStart', cornerEdge, $event)"
    @dblclick="emit('reset')"
  >
    <div
      class="size-2 rounded-sm border-t-2 border-primary/0 transition-colors group-hover/resize:border-primary/60"
      :class="
        horizontalEdge === 'left' ? 'mt-0.5 ms-0.5 border-l-2' : 'mt-0.5 me-0.5 ms-auto border-r-2'
      "
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { PopoverResizeEdge } from '@renderer/composables/usePopoverResize'

const props = withDefaults(
  defineProps<{
    horizontalEdge: 'left' | 'right'
    label?: string
  }>(),
  {
    label: 'popover'
  }
)

const emit = defineEmits<{
  resizeStart: [edge: PopoverResizeEdge, event: PointerEvent]
  reset: []
}>()

const cornerEdge = computed<PopoverResizeEdge>(() =>
  props.horizontalEdge === 'left' ? 'top-left' : 'top-right'
)
</script>
