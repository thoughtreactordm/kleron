<template>
  <!-- A live tile's dot shows only when there is something to say: running or
       needs-you. Idle has none (a hollow ring at this size read as a glitch).
       Hidden while the tile is a tab: it sits on the seam, and the sheet shows
       the status. Outside the popover, so the button itself is the trigger and
       keyboard focus opens the peek. -->
  <UChip
    :show="space.live && !open && status !== 'idle'"
    :color="status === 'needs-you' ? 'warning' : 'success'"
    size="sm"
    position="top-right"
    inset
    :ui="{ base: 'ring-0' }"
  >
    <!-- Rendered like the top menus and the panel "+": on hover or focus the
         tile becomes a tab and the peek sheet hangs flush off its right edge
         (useTabJoin). -->
    <UPopover
      v-model:open="open"
      mode="hover"
      :open-delay="250"
      :close-delay="150"
      :content="{ side: 'right', align: 'start', sideOffset: 0 }"
      :ui="{ content: `relative overflow-visible shadow-sheet-end! ${sheetCornerClass}` }"
    >
      <UButton
        ref="trigger"
        :aria-label="`${space.name}${current ? ' (current)' : ''}`"
        :aria-current="current ? 'page' : undefined"
        color="neutral"
        variant="ghost"
        class="size-10 justify-center rounded-lg p-0 text-sm"
        :class="[tileClass, tabClass]"
        @click="emit('select')"
      >
        <SpaceMark :space="space" />
      </UButton>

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
            @open="emit('select')"
            @toggle-pin="emit('toggle-pin')"
            @suspend="emit('suspend')"
            @close="emit('close')"
          />
        </div>
      </template>
    </UPopover>
  </UChip>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import SpacePeek from './SpacePeek.vue'
import SpaceMark from './SpaceMark.vue'
import TabJoinSeam from '../layout/TabJoinSeam.vue'
import { useTabJoin } from '@renderer/composables/useTabJoin'
import { peekBoard, spaceStatus, type StripSpace } from '@renderer/composables/useSpacesStrip'

const props = defineProps<{
  space: StripSpace
  current: boolean
  /** It is on screen (current, and not behind the Hub). */
  here: boolean
}>()
const emit = defineEmits<{
  peek: [open: boolean]
  select: []
  'toggle-pin': []
  suspend: []
  close: []
}>()

const open = ref(false)
watch(open, (value) => {
  emit('peek', value)
  if (value && props.space.live) peekBoard(props.space.id)
})

const status = computed(() => spaceStatus(props.space))

// Open spaces are small cards, the same surface and ring as the panels, so
// they read in light and dark modes alike. The current one carries the
// primary colour; pinned-but-closed and suspended ones are just their dimmed letter.
const tileClass = computed(() => {
  if (props.current) return 'bg-default ring ring-primary/50 text-primary'
  if (props.space.live) return 'bg-default ring ring-default text-toned hover:text-highlighted'
  return 'text-dimmed hover:bg-default hover:ring hover:ring-default hover:text-toned'
})

const trigger = ref<{ $el: HTMLElement } | null>(null)
const sheetBody = ref<HTMLElement | null>(null)
const {
  join,
  sheetCornerClass,
  triggerClass: tabClass
} = useTabJoin(
  () => open.value,
  () => trigger.value?.$el,
  () => 'right',
  // Hover cards don't set aria-controls, so hand the sheet over directly
  () => sheetBody.value?.parentElement
)
</script>
