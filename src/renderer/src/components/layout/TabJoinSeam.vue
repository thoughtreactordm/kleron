<template>
  <template v-if="join">
    <!-- Erases the sheet's ring where it meets the open trigger, so the two
         read as one tab-and-sheet shape. -->
    <span
      aria-hidden="true"
      class="pointer-events-none absolute h-px bg-default"
      :class="join.side === 'top' ? '-bottom-px' : '-top-px'"
      :style="{ left: `${join.left}px`, width: `${join.width}px` }"
    />
    <!-- The panel tabs' concave flare (PanelHost §9.4) on the trigger's
         trailing corner. It sits in the sheet, which stacks above the trigger,
         so it paints over the sheet's ring the way a tab flare paints over the
         strip line. Its first column covers the trigger's side ring. -->
    <span
      aria-hidden="true"
      class="pointer-events-none absolute size-(--kleron-flare-size) border-r border-default bg-default [corner-shape:scoop]"
      :class="
        join.side === 'top'
          ? 'top-full border-b rounded-br-[100%]'
          : 'bottom-full border-t rounded-tr-[100%]'
      "
      :style="{ left: `${join.left + join.width}px` }"
    />
  </template>
</template>

<script setup lang="ts">
import type { TabJoin } from '@renderer/composables/useTabJoin'

/** Rendered inside a sheet positioned `relative` and not clipping its overflow. */
defineProps<{ join: TabJoin | null }>()
</script>
