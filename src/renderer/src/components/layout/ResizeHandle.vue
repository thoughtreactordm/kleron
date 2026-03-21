<template>
  <div
    :class="[
      'flex items-center justify-center hover:bg-primary/20 active:bg-primary/30 shrink-0',
      direction === 'horizontal'
        ? 'cursor-ew-resize border-x border-default'
        : 'cursor-ns-resize border-y border-default'
    ]"
    @mousedown="onMouseDown"
  >
    <div
      :class="[
        'rounded-full bg-muted',
        direction === 'horizontal' ? 'h-8 w-0.5' : 'w-8 h-0.5'
      ]"
    />
  </div>
</template>

<script setup lang="ts">
const props = defineProps<{
  direction: 'horizontal' | 'vertical'
}>()

const emit = defineEmits<{
  resizeStart: [e: MouseEvent]
}>()

function onMouseDown(e: MouseEvent): void {
  e.preventDefault()
  document.body.style.cursor = props.direction === 'horizontal' ? 'ew-resize' : 'ns-resize'
  document.body.style.userSelect = 'none'
  emit('resizeStart', e)
}
</script>
