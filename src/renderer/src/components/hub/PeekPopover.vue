<template>
  <!-- A strip peek (spec-hub H7, H17; spec-familiar-squad U1), hung off its
       trigger as a tab and sheet (useTabJoin): a space's, or a Familiar's.
       The sheet sits a small gap clear of the trigger, or of the nearest
       `[data-peek-container]` around it (the Squad box, whose border is the
       visible edge), level with the trigger; the tab reaches across the gap.
       Hover or keyboard focus opens it after a short delay, and it stays open
       while the pointer moves into it, so its actions can be clicked. The
       default slot is the trigger: bind `triggerRef` as its ref and add
       `tabClass`. The `body` slot is the sheet.

       A trigger can also pin a larger sheet open (`v-model:pinned`, the
       `pinned` slot), as a Familiar's tile does with its thread (U13). It hangs
       off the same tab, holds the hover peek shut while open, and stays until
       Escape, a click outside, or a second click on the trigger (U21). -->
  <UPopover
    v-model:open="open"
    mode="hover"
    :open-delay="250"
    :close-delay="150"
    :content="{
      side: side ?? 'right',
      align: align ?? 'start',
      sideOffset: TAB_JOIN_GAP,
      reference: hangFrom ?? undefined
    }"
    :ui="{ content: sheetClass }"
  >
    <slot
      :trigger-ref="setTrigger"
      :tab-class="tabClass"
      :open="open || pinned || joined"
      :dismiss="dismiss"
    />

    <template #content>
      <TabJoinSeam :join="join" />
      <div
        ref="sheetBody"
        class="w-72"
      >
        <slot name="body" />
      </div>
    </template>
  </UPopover>

  <UPopover
    v-if="$slots.pinned"
    v-model:open="pinned"
    :reference="hangFrom ?? undefined"
    :content="{
      side: side ?? 'right',
      align: align ?? 'start',
      sideOffset: TAB_JOIN_GAP,
      onPointerDownOutside: keepOnTrigger,
      onFocusOutside: keepOnTrigger
    }"
    :ui="{ content: sheetClass }"
  >
    <template #content>
      <TabJoinSeam :join="join" />
      <div ref="pinnedBody">
        <slot name="pinned" />
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch, type ComponentPublicInstance } from 'vue'
import TabJoinSeam from '../layout/TabJoinSeam.vue'
import { TAB_JOIN_GAP, useTabJoin } from '@renderer/composables/useTabJoin'

const props = defineProps<{
  /** Keep it shut, as while the trigger is being renamed or dragged onto. */
  disabled?: boolean
  /**
   * Which of the trigger's edges the sheets line up with: `end` for triggers
   * low in the strip (Familiar tiles), so the sheets grow upward from them.
   */
  align?: 'start' | 'end'
  /**
   * The trigger's side the sheets open on: `right` off the strip, `top` off a
   * row of tiles, `left` off the Hub's right column.
   */
  side?: 'top' | 'right' | 'left'
}>()
const emit = defineEmits<{ peek: [open: boolean] }>()
const pinned = defineModel<boolean>('pinned', { default: false })

// Closing the pinned sheet or clicking through a trigger shouldn't leave the
// peek open or bring it straight back while the pointer rests on the trigger:
// it stays shut until the pointer leaves.
const quiet = ref(false)
watch(pinned, (now, was) => {
  if (was && !now) quiet.value = true
})

function dismiss(): void {
  quiet.value = true
  open.value = false
}
defineExpose({ dismiss })

const held = computed(() => !!props.disabled || pinned.value || quiet.value)

const open = ref(false)
watch(open, (value) => {
  // Opening while held shut is undone before it paints.
  if (value && held.value) {
    open.value = false
    return
  }
  emit('peek', value)
})
watch(held, (off) => {
  if (off) open.value = false
})

const trigger = ref<HTMLElement | null>(null)
function setTrigger(el: Element | ComponentPublicInstance | null): void {
  trigger.value =
    el instanceof HTMLElement ? el : ((el as ComponentPublicInstance | null)?.$el ?? null)
}
const unquiet = (): void => {
  quiet.value = false
}
watch(trigger, (el, before) => {
  before?.removeEventListener('pointerleave', unquiet)
  el?.addEventListener('pointerleave', unquiet)
})
onUnmounted(() => trigger.value?.removeEventListener('pointerleave', unquiet))

/** A click on the trigger toggles the pinned sheet itself, rather than dismissing it first. */
function keepOnTrigger(e: Event): void {
  const target = (e as CustomEvent<{ originalEvent: Event }>).detail?.originalEvent?.target
  if (target instanceof Node && trigger.value?.contains(target)) e.preventDefault()
}

// ── Hanging clear of the trigger ───────────────────────────────────────────

/**
 * Where the sheets are placed from: the container's sides (or the trigger's,
 * with no container) and the trigger's top and bottom, so a sheet clears the
 * container but stays level with the row it peeks. Floating UI reads it
 * fresh on every reposition.
 */
const hangFrom = computed(() => {
  const el = trigger.value
  if (!el) return null
  return {
    contextElement: el,
    getBoundingClientRect: (): DOMRect => {
      const t = el.getBoundingClientRect()
      const c = (el.closest('[data-peek-container]') ?? el).getBoundingClientRect()
      return new DOMRect(c.left, t.top, c.width, t.height)
    }
  }
})

// ── Joining the trigger as a tab ───────────────────────────────────────────

const sheetBody = ref<HTMLElement | null>(null)
const pinnedBody = ref<HTMLElement | null>(null)
const {
  join,
  sheetCornerClass,
  triggerClass: tabClass
} = useTabJoin(
  // Keyed by sheet, so going from the peek to the pinned sheet re-measures.
  () => (pinned.value ? 'pinned' : open.value ? 'peek' : null),
  () => trigger.value,
  () => props.side ?? 'right',
  // Neither sheet's trigger sets aria-controls, so hand the sheet over directly
  () => (pinned.value ? pinnedBody : sheetBody).value?.parentElement
)

const joined = computed(() => Boolean(join.value))
// Skip the exit animation when held shut by a click-through, menu, rename or
// Hub exit so the trigger drops its flat tab edge immediately instead of holding
// it through a view transition.
const immediateDismiss = computed(() => !!props.disabled || quiet.value)

// The shadow falls away from the tab, on whichever side the sheet landed.
// `fx-sheet-*` pairs with main.css (flat directional `--tw-shadow`) and
// theme/polish.css (Depth directional `--fx-drop` / `--fx-float`) before
// `TabJoinSeam`'s `.fx-join` measurement lands.
const SHEET_SHADOW = {
  right: 'fx-sheet-end',
  left: 'fx-sheet-start',
  top: 'fx-sheet-top',
  bottom: ''
} as const
// Hold the sheet invisible for the two frames Floating UI takes to place it,
// then glide and fade it out along the join axis (`.peek-sheet-*` in main.css).
// The trigger starts flattening its joined corners immediately on open so they
// meet the bridge cleanly as the sheet emerges.
const sheetClass = computed(
  () =>
    `relative overflow-visible peek-sheet ${SHEET_SHADOW[join.value?.side ?? props.side ?? 'right']} ${sheetCornerClass.value} ${joined.value && !immediateDismiss.value ? 'peek-sheet-ready' : 'peek-sheet-pending'}`
)
</script>
