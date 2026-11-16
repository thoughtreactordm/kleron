<template>
  <!-- A space's peek (spec-hub H7, H17), hung off its trigger as a tab and
       sheet (useTabJoin): the strip's tiles and the Hub's live cards. Hover or
       keyboard focus opens it after a short delay, and it stays open while the
       pointer moves into it, so its actions can be clicked. The default slot
       is the trigger: bind `triggerRef` as its ref and add `tabClass`. -->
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
        <SpacePeek
          :space="space"
          :current="current"
          :here="here"
          :hint="hint"
          @open="emit('open')"
          @toggle-pin="emit('toggle-pin')"
          @suspend="emit('suspend')"
          @close="emit('close')"
        />
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { ref, watch, type ComponentPublicInstance } from 'vue'
import SpacePeek from './SpacePeek.vue'
import TabJoinSeam from '../layout/TabJoinSeam.vue'
import { useTabJoin } from '@renderer/composables/useTabJoin'
import { peekBoard, type StripSpace } from '@renderer/composables/useSpacesStrip'

const props = defineProps<{
  space: StripSpace
  current: boolean
  /** It is on screen (current, and not behind the Hub). */
  here: boolean
  /** The peek footer's hint, in place of "Click the tile to …". */
  hint?: string
  /** Keep it shut, as while the trigger is being renamed. */
  disabled?: boolean
}>()
const emit = defineEmits<{
  peek: [open: boolean]
  open: []
  'toggle-pin': []
  suspend: []
  close: []
}>()

const open = ref(false)
watch(open, (value) => {
  // Opening while disabled is undone before it paints.
  if (value && props.disabled) {
    open.value = false
    return
  }
  emit('peek', value)
  if (value && props.space.live) peekBoard(props.space.id)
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
