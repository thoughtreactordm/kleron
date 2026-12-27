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
    :ui="{ base: 'ring-0 forced-color-adjust-none' }"
  >
    <!-- Rendered like the top menus and the panel "+": on hover or focus the
         tile becomes a tab reaching out to the peek sheet, hung just clear of
         its right edge. -->
    <SpacePeekPopover
      :space="space"
      :current="current"
      :here="here"
      :disabled="quiet"
      @peek="onPeek"
      @open="emit('select')"
      @toggle-pin="emit('toggle-pin')"
      @suspend="emit('suspend')"
      @close="emit('close')"
    >
      <template #default="{ triggerRef, tabClass, open: peeking, dismiss }">
        <UButton
          :ref="triggerRef"
          :aria-label="ariaLabel"
          :aria-current="current ? 'page' : undefined"
          color="neutral"
          variant="ghost"
          class="size-11 justify-center rounded-lg p-0 text-sm transition-[color,background-color,border-color,border-radius,box-shadow]"
          :class="[space.live && 'fx-raised', peeking ? '' : tileClass, tabClass]"
          @click="onSelect(dismiss)"
        >
          <SpaceMark :space="space" />
        </UButton>
      </template>
    </SpacePeekPopover>
  </UChip>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import SpaceMark from './SpaceMark.vue'
import SpacePeekPopover from './SpacePeekPopover.vue'
import { spaceStatus, type StripSpace } from '@renderer/composables/useSpacesStrip'

const props = defineProps<{
  space: StripSpace
  current: boolean
  /** It is on screen (current, and not behind the Hub). */
  here: boolean
  /** Keep the peek shut, as while the tile's right-click menu is open. */
  quiet?: boolean
}>()
const emit = defineEmits<{
  peek: [open: boolean]
  select: []
  'toggle-pin': []
  suspend: []
  close: []
}>()

const open = ref(false)
function onPeek(value: boolean): void {
  open.value = value
  emit('peek', value)
}

function onSelect(dismiss: () => void): void {
  dismiss()
  emit('select')
}

const status = computed(() => spaceStatus(props.space))

// The chip's colour says running or needs-you; the name says it too.
const STATUS_SPOKEN = { running: ', working', 'needs-you': ', needs you', idle: '' } as const
const ariaLabel = computed(
  () =>
    `${props.space.name}${props.current ? ' (current)' : ''}${props.space.live ? STATUS_SPOKEN[status.value] : ''}`
)

// Open spaces are small cards, the same surface and ring as the panels, so
// they read in light and dark modes alike. The current one carries the
// primary colour; pinned-but-closed and suspended ones are just their dimmed letter.
// Live tiles use an opaque hover mix rather than ghost's `hover:bg-elevated`,
// which matches `bg-canvas` in light mode and makes the tile's fill vanish.
const LIVE_TILE_HOVER = 'hover:bg-[color-mix(in_oklab,var(--ui-bg-elevated)_35%,var(--ui-bg))]'
const tileClass = computed(() => {
  if (props.current) return `bg-default ring ring-primary/50 text-primary ${LIVE_TILE_HOVER}`
  if (props.space.live)
    return `bg-default ring ring-default text-toned hover:text-highlighted ${LIVE_TILE_HOVER}`
  return 'text-dimmed hover:bg-default hover:ring hover:ring-default hover:text-toned'
})
</script>
