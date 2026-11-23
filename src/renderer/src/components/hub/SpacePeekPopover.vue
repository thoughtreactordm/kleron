<template>
  <!-- A space's peek (spec-hub H7, H17): the strip's tiles and the Hub's live
       cards. The default slot is the trigger, as PeekPopover's. -->
  <PeekPopover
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
        @open="emit('open')"
        @toggle-pin="emit('toggle-pin')"
        @suspend="emit('suspend')"
        @close="emit('close')"
      />
    </template>
  </PeekPopover>
</template>

<script setup lang="ts">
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

function onPeek(value: boolean): void {
  emit('peek', value)
  if (value && props.space.live) peekBoard(props.space.id)
}
</script>
