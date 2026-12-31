<template>
  <!-- A space's peek: the strip's tiles and the Hub's live cards. The default slot is the trigger,
       as PeekPopover's. -->
  <PeekPopover
    ref="popover"
    :disabled="disabled"
    @peek="onPeek"
  >
    <template #default="slot">
      <slot v-bind="slot" />
    </template>

    <template #body>
      <SpacePeek
        :space="space"
        :current="current"
        :here="here"
        :hint="hint"
        @open="onOpen"
        @toggle-pin="emit('toggle-pin')"
        @suspend="onSuspend"
        @close="onClose"
        @dismiss="onDismiss"
      />
    </template>
  </PeekPopover>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import PeekPopover from './PeekPopover.vue'
import SpacePeek from './SpacePeek.vue'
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

const popover = ref<InstanceType<typeof PeekPopover> | null>(null)

function onOpen(): void {
  popover.value?.dismiss()
  emit('open')
}

function onSuspend(): void {
  popover.value?.dismiss()
  emit('suspend')
}

function onClose(): void {
  popover.value?.dismiss()
  emit('close')
}

function onDismiss(): void {
  popover.value?.dismiss()
}

function onPeek(value: boolean): void {
  emit('peek', value)
  if (value && props.space.live) peekBoard(props.space.id)
}
</script>
