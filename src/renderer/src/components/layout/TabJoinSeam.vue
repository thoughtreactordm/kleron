<template>
  <template v-if="join">
    <!-- A sheet hung clear of its trigger (PeekPopover's `hang`): the tab's
         surface and edge lines carried across the gap, so the trigger still
         reaches the sheet. Its ends cover the trigger's ring on that side and
         the sheet's, and the flares below paint over it where it meets the
         sheet. -->
    <span
      v-if="hasBridge"
      aria-hidden="true"
      class="pointer-events-none absolute border-default bg-[var(--kleron-tab-surface,var(--ui-bg))]"
      :class="bridgeClass"
      :data-fx-join-rim="hasTopRim ? 'top' : undefined"
      :style="bridgeStyle"
    />
    <!-- Erases the sheet's ring where it meets the open trigger, so the two
         read as one tab-and-sheet shape. `fx-join` keeps a joined sheet solid
         under the Glass polish (theme/polish.css): the seam and flares are. -->
    <span
      aria-hidden="true"
      class="fx-join pointer-events-none absolute bg-[var(--kleron-tab-surface,var(--ui-bg))]"
      :data-fx-join-side="join.side"
      :data-fx-join-start="joinsAtStart(join) ? 'true' : 'false'"
      :data-fx-join-rim="hasTopRim ? 'top' : undefined"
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
      class="pointer-events-none absolute size-(--kleron-flare-size) border-default bg-[var(--kleron-tab-surface,var(--ui-bg))] [corner-shape:scoop]"
      :class="flareClass"
      :style="flareStyle"
    />
    <!-- The same flare, mirrored, on the leading corner when the trigger
         doesn't sit at the sheet's start. -->
    <span
      v-if="!joinsAtStart(join)"
      aria-hidden="true"
      class="pointer-events-none absolute size-(--kleron-flare-size) border-default bg-[var(--kleron-tab-surface,var(--ui-bg))] [corner-shape:scoop]"
      :class="leadFlareClass"
      :style="leadFlareStyle"
    />
  </template>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { joinsAtEnd, joinsAtStart, type TabJoin } from '@renderer/composables/useTabJoin'

/**
 * Rendered inside a sheet positioned `relative` and not clipping its overflow.
 * Paints with the tab's surface, `--kleron-tab-surface` (see useTabJoin).
 */
const props = defineProps<{ join: TabJoin | null }>()

const hairlineOf = (j: TabJoin): number => j.hairline ?? 1

const hasBridge = computed(() => {
  const j = props.join
  return !!j && j.reach >= hairlineOf(j) * 0.5
})

/** Flush-top side joins share one straight top edge across trigger, bridge, seam and sheet. */
const hasTopRim = computed(() => {
  const j = props.join
  return !!j && (j.side === 'left' || j.side === 'right') && joinsAtStart(j)
})

const bridgeClass = computed(
  () =>
    ({
      top: 'top-full border-x',
      bottom: 'bottom-full border-x',
      right: 'right-full border-y',
      left: 'left-full border-y'
    })[props.join?.side ?? 'bottom']
)

/**
 * Lined up with the trigger's ring, which sits one device hairline outside it,
 * and overlapped one hairline into the trigger's square-cornered `bg-default`
 * box so fractional zoom rounding never exposes the trigger's joined-edge ring.
 */
const bridgeStyle = computed(() => {
  const j = props.join
  if (!j) return {}
  const h = hairlineOf(j)
  const along = { start: `${j.offset - h}px`, size: `${j.length + h * 2}px` }
  const cross = `${j.reach + h}px`
  return j.side === 'left' || j.side === 'right'
    ? { top: along.start, height: along.size, width: cross }
    : { left: along.start, width: along.size, height: cross }
})

const seamStyle = computed(() => {
  const j = props.join
  if (!j) return {}
  const h = hairlineOf(j)
  // A bridged join already covers up to the sheet; a flush join (`reach` 0)
  // spans two hairlines outward so both the sheet's and trigger's rings erase.
  const span = hasBridge.value ? h : h * 2
  const cross = {
    top: { bottom: `-${span}px`, height: `${span}px` },
    bottom: { top: `-${span}px`, height: `${span}px` },
    right: { left: `-${span}px`, width: `${span}px` },
    left: { right: `-${span}px`, width: `${span}px` }
  }[j.side]
  return j.side === 'left' || j.side === 'right'
    ? { ...cross, top: `${j.offset}px`, height: `${j.length}px` }
    : { ...cross, left: `${j.offset}px`, width: `${j.length}px` }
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
