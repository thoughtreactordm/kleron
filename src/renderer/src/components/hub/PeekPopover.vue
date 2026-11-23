<template>
  <!-- A strip peek (spec-hub H7, H17; spec-familiar-squad U1), hung off its
       trigger as a tab and sheet (useTabJoin): a space's, or a Familiar's.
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
    :content="{ side: 'right', align: align ?? 'start', sideOffset: 0 }"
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
    :reference="trigger ?? undefined"
    :content="{
      side: 'right',
      align: align ?? 'start',
      sideOffset: 0,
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
import { useTabJoin } from '@renderer/composables/useTabJoin'

const props = defineProps<{
  /** Keep it shut, as while the trigger is being renamed or dragged onto. */
  disabled?: boolean
  /**
   * Which of the trigger's edges the sheets line up with: `end` for triggers
   * low in the strip (Familiar tiles), so the sheets grow upward from them.
   */
  align?: 'start' | 'end'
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
  () => 'right',
  // Neither sheet's trigger sets aria-controls, so hand the sheet over directly
  () => (pinned.value ? pinnedBody : sheetBody).value?.parentElement
)

const sheetClass = computed(
  () => `relative overflow-visible shadow-sheet-end! ${sheetCornerClass.value}`
)
</script>
