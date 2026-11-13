<template>
  <!-- Rendered like the top menus and the panel "+": on hover the tile becomes
       a tab and the peek sheet hangs flush off its right edge (useTabJoin). -->
  <UPopover
    v-model:open="open"
    mode="hover"
    :open-delay="250"
    :close-delay="150"
    :content="{ side: 'right', align: 'start', sideOffset: 0 }"
    :ui="{ content: `relative overflow-visible shadow-sheet-end! ${sheetCornerClass}` }"
  >
    <!-- Idle shows no dot: only running and needs-you earn a mark. Hidden while
         the tile is a tab: it sits on the seam, and the sheet shows the status. -->
    <UChip
      :show="space.live && status !== 'idle' && !open"
      :color="status === 'needs-you' ? 'warning' : 'success'"
      size="sm"
      position="top-right"
      inset
      :ui="{ base: 'ring-0' }"
    >
      <UButton
        ref="trigger"
        :label="space.icon ? undefined : label"
        :aria-label="`${space.name}${current ? ' (current)' : ''}`"
        :aria-current="current ? 'page' : undefined"
        color="neutral"
        variant="ghost"
        class="size-10 justify-center rounded-lg p-0 text-sm font-semibold tracking-wide"
        :class="[tileClass, tabClass]"
        @click="emit('select')"
      >
        <!-- The project's own app icon when it has one; the monogram (label)
             otherwise. The slot itself is conditional: an empty default slot
             would still replace the label. An SVG icon is drawn as a mask in
             the tile's text colour, so it follows the theme; a raster icon
             keeps its own colours. -->
        <template
          v-if="space.icon"
          #default
        >
          <span
            v-if="mask"
            class="size-6 bg-current"
            :style="{
              maskImage: mask,
              maskSize: 'contain',
              maskRepeat: 'no-repeat',
              maskPosition: 'center'
            }"
            aria-hidden="true"
          />
          <img
            v-else
            :src="space.icon"
            alt=""
            class="size-6 object-contain"
            :class="!space.live && 'opacity-50 grayscale'"
          />
        </template>
      </UButton>
    </UChip>

    <template #content>
      <TabJoinSeam :join="join" />
      <div ref="sheetBody">
        <SpacePeek
          :space="space"
          :current="current"
          @suspend="emit('suspend')"
          @toggle-pin="emit('toggle-pin')"
        />
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import SpacePeek from './SpacePeek.vue'
import TabJoinSeam from '../layout/TabJoinSeam.vue'
import { useTabJoin } from '@renderer/composables/useTabJoin'
import { spaceStatus, svgMask, type StripSpace } from '@renderer/composables/useSpacesStrip'

const props = defineProps<{ space: StripSpace; label: string; current: boolean }>()
const emit = defineEmits<{
  peek: [open: boolean]
  select: []
  suspend: []
  'toggle-pin': []
}>()

const open = ref(false)
watch(open, (value) => emit('peek', value))

const status = computed(() => spaceStatus(props.space))
const mask = computed(() => svgMask(props.space.icon))

// Open spaces are small cards, the same surface and ring as the panels, so
// they read in light and dark modes alike. The current one carries the
// primary colour; pinned-but-closed ones are just their dimmed letter.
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
