<template>
  <template v-if="join">
    <!-- A sheet hung clear of its trigger (PeekPopover's `hang`): the tab's
         surface and edge lines carried across the gap, so the trigger still
         reaches the sheet. Its ends cover the trigger's ring on that side and
         the sheet's, and the flares below paint over it where it meets the
         sheet. -->
    <span
      v-if="join.reach >= 1"
      aria-hidden="true"
      class="pointer-events-none absolute border-default bg-default"
      :class="bridgeClass"
      :style="bridgeStyle"
    />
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
         strip line. Its first row or column covers the trigger's side ring.
         A trigger at the sheet's end (a bottom-of-strip tile, its sheet
         shifted up to fit) has no trailing corner to flare. -->
    <span
      v-if="!joinsAtEnd(join)"
      aria-hidden="true"
      class="pointer-events-none absolute size-(--kleron-flare-size) border-default bg-default [corner-shape:scoop]"
      :class="flareClass"
      :style="flareStyle"
    />
    <!-- The same flare, mirrored, on the leading corner when the trigger
         doesn't sit at the sheet's start. -->
    <span
      v-if="!joinsAtStart(join)"
      aria-hidden="true"
      class="pointer-events-none absolute size-(--kleron-flare-size) border-default bg-default [corner-shape:scoop]"
      :class="leadFlareClass"
      :style="leadFlareStyle"
    />
  </template>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { joinsAtEnd, joinsAtStart, type TabJoin } from '@renderer/composables/useTabJoin'

/** Rendered inside a sheet positioned `relative` and not clipping its overflow. */
const props = defineProps<{ join: TabJoin | null }>()

const bridgeClass = computed(
  () =>
    ({
      top: 'top-full border-x',
      bottom: 'bottom-full border-x',
      right: 'right-full border-y',
      left: 'left-full border-y'
    })[props.join?.side ?? 'bottom']
)

/** Lined up with the trigger's ring, which sits a pixel outside it. */
const bridgeStyle = computed(() => {
  const j = props.join
  if (!j) return {}
  const along = { start: `${j.offset - 1}px`, size: `${j.length + 2}px` }
  return j.side === 'left' || j.side === 'right'
    ? { top: along.start, height: along.size, width: `${j.reach}px` }
    : { left: along.start, width: along.size, height: `${j.reach}px` }
})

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

/**
 * A flare's size, clamped to the sheet edge left beside the trigger, so a
 * trigger a few px from the sheet's end gets a smaller flare rather than one
 * hanging past the sheet.
 */
const flareSize = (room: number): string => `min(var(--kleron-flare-size), ${Math.max(room, 0)}px)`

const flareStyle = computed(() => {
  const j = props.join
  if (!j) return {}
  const end = `${j.offset + j.length}px`
  const size = flareSize(j.extent - j.offset - j.length)
  return j.side === 'left' || j.side === 'right'
    ? { top: end, width: size, height: size }
    : { left: end, width: size, height: size }
})

const leadFlareClass = computed(
  () =>
    ({
      top: 'top-full border-l border-b rounded-bl-[100%]',
      bottom: 'bottom-full border-l border-t rounded-tl-[100%]',
      right: 'right-full border-l border-t rounded-tl-[100%]',
      left: 'left-full border-r border-t rounded-tr-[100%]'
    })[props.join?.side ?? 'bottom']
)

const leadFlareStyle = computed(() => {
  const j = props.join
  if (!j) return {}
  const size = flareSize(j.offset)
  const start = `calc(${j.offset}px - ${size})`
  return j.side === 'left' || j.side === 'right'
    ? { top: start, width: size, height: size }
    : { left: start, width: size, height: size }
})
</script>
