<template>
  <!-- Hung off its trigger as a tab and sheet (useTabJoin); bind triggerRef as the trigger's ref and
       add tabClass. The sheet clears the trigger or nearest `[data-peek-container]` by a gap.
       v-model:pinned holds a larger sheet until Escape, an outside click or a second trigger click. -->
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
      :open="open || pinned"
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

// Closing the pinned sheet with the pointer still on the trigger shouldn't
// bring the peek straight back: it waits until the pointer leaves.
const quiet = ref(false)
watch(pinned, (now, was) => {
  if (was && !now) quiet.value = true
})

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

/**
 * Sheets are placed from the container's sides (or the trigger's, with no container) and the
 * trigger's top and bottom, so they clear the container but stay level with the row. Floating UI
 * reads it fresh on every reposition.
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

// The shadow falls away from the tab, on whichever side the sheet landed. The `fx-sheet-end`,
// `fx-sheet-start` and `fx-sheet-top` classes pair with main.css and theme/polish.css before
// `TabJoinSeam`'s `.fx-join` measurement lands.
const SHEET_SHADOW = {
  right: 'fx-sheet-end',
  left: 'fx-sheet-start',
  top: 'fx-sheet-top',
  bottom: ''
} as const
const sheetClass = computed(
  () =>
    `relative overflow-visible ${SHEET_SHADOW[join.value?.side ?? props.side ?? 'right']} ${sheetCornerClass.value}`
)
</script>
