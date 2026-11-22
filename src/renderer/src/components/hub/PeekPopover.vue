<template>
  <!-- A strip peek (spec-hub H7, H17; spec-familiar-squad U1), hung off its
       trigger as a tab and sheet (useTabJoin): a space's, or a Familiar's.
       Hover or keyboard focus opens it after a short delay, and it stays open
       while the pointer moves into it, so its actions can be clicked. The
       default slot is the trigger: bind `triggerRef` as its ref and add
       `tabClass`. The `body` slot is the sheet. -->
  <UPopover
    v-model:open="open"
    mode="hover"
    :open-delay="250"
    :close-delay="150"
    :content="{ side: 'right', align: 'start', sideOffset: 0 }"
    :ui="{ content: `relative overflow-visible shadow-sheet-end! ${sheetCornerClass}` }"
  >
    <slot
      :trigger-ref="setTrigger"
      :tab-class="tabClass"
      :open="open"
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
</template>

<script setup lang="ts">
import { ref, watch, type ComponentPublicInstance } from 'vue'
import TabJoinSeam from '../layout/TabJoinSeam.vue'
import { useTabJoin } from '@renderer/composables/useTabJoin'

const props = defineProps<{
  /** Keep it shut, as while the trigger is being renamed or dragged onto. */
  disabled?: boolean
}>()
const emit = defineEmits<{ peek: [open: boolean] }>()

const open = ref(false)
watch(open, (value) => {
  // Opening while disabled is undone before it paints.
  if (value && props.disabled) {
    open.value = false
    return
  }
  emit('peek', value)
})
watch(
  () => props.disabled,
  (off) => {
    if (off) open.value = false
  }
)

const trigger = ref<HTMLElement | null>(null)
function setTrigger(el: Element | ComponentPublicInstance | null): void {
  trigger.value =
    el instanceof HTMLElement ? el : ((el as ComponentPublicInstance | null)?.$el ?? null)
}

const sheetBody = ref<HTMLElement | null>(null)
const {
  join,
  sheetCornerClass,
  triggerClass: tabClass
} = useTabJoin(
  () => open.value,
  () => trigger.value,
  () => 'right',
  // Hover cards don't set aria-controls, so hand the sheet over directly
  () => sheetBody.value?.parentElement
)
</script>
