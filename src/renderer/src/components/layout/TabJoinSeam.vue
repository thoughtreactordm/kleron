<template>
  <template v-if="join">
    <!-- Erases the sheet's ring where it meets the open trigger, so the two
         read as one tab-and-sheet shape. -->
    <span
      aria-hidden="true"
      class="pointer-events-none absolute bg-default"
      :class="seamClass"
      :style="seamStyle"
    />
    <!-- The panel tabs' concave flare (PanelHost §9.4) on the trigger's
         trailing corner: right of it for top/bottom sheets, below it for
         left/right ones. It sits in the sheet, which stacks above the trigger,
         so it paints over the sheet's ring the way a tab flare paints over the
         strip line. Its first row or column covers the trigger's side ring. -->
    <span
      aria-hidden="true"
      class="pointer-events-none absolute size-(--kleron-flare-size) border-default bg-default [corner-shape:scoop]"
      :class="flareClass"
      :style="flareStyle"
    />
  </template>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { TabJoin } from '@renderer/composables/useTabJoin'

/** Rendered inside a sheet positioned `relative` and not clipping its overflow. */
const props = defineProps<{ join: TabJoin | null }>()

const seamClass = computed(
  () =>
    ({
      top: 'h-px -bottom-px',
      bottom: 'h-px -top-px',
      right: 'w-px -left-px',
      left: 'w-px -right-px'
    })[props.join?.side ?? 'bottom']
)

const seamStyle = computed(() => {
  const j = props.join
  if (!j) return {}
  return j.side === 'left' || j.side === 'right'
    ? { top: `${j.offset}px`, height: `${j.length}px` }
    : { left: `${j.offset}px`, width: `${j.length}px` }
})

const flareClass = computed(
  () =>
    ({
      top: 'top-full border-r border-b rounded-br-[100%]',
      bottom: 'bottom-full border-r border-t rounded-tr-[100%]',
      right: 'right-full border-l border-b rounded-bl-[100%]',
      left: 'left-full border-r border-b rounded-br-[100%]'
    })[props.join?.side ?? 'bottom']
)

const flareStyle = computed(() => {
  const j = props.join
  if (!j) return {}
  const end = `${j.offset + j.length}px`
  return j.side === 'left' || j.side === 'right' ? { top: end } : { left: end }
})
</script>
