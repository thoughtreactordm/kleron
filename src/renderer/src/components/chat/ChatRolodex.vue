<template>
  <nav
    aria-label="Chat rolodex"
    class="flex w-4 flex-col items-center py-3"
  >
    <UButton
      v-if="hasMoreOlder"
      icon="i-lucide-chevrons-up"
      color="neutral"
      variant="ghost"
      size="xs"
      :loading="loadingOlder"
      aria-label="Load earlier messages"
      class="mb-1 p-0.5"
      @click="emit('loadEarlier')"
    />
    <!-- The whole track is the hit area: dots are a few pixels wide, so a click
         anywhere along it takes the dot nearest the pointer. Each dot is also a
         real button for keyboard users (one tab stop, arrows move). -->
    <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events, kleron-a11y/no-static-element-interactions -- pointer scrubbing surface; the dot buttons inside carry the keyboard path -->
    <div
      ref="trackRef"
      class="relative w-full min-h-0 flex-1"
      @pointermove="onPointerMove"
      @pointerleave="onPointerLeave"
      @click="onTrackClick"
    >
      <!-- Dots wait for the track's height, so they appear at their own spot
           instead of sliding down from the top. A new dot zooms in where it sits:
           `starting:` is its first frame, on the `scale` property, which works
           in the dot's own space because the position is on `translate`. -->
      <template v-if="trackHeight > 0">
        <button
          v-for="(m, i) in shown"
          :key="m.key"
          :ref="(el) => setDotRef(el, i)"
          type="button"
          :tabindex="i === tabStop ? 0 : -1"
          :aria-label="`${ROLODEX_KIND_LABEL[m.kind]}: ${m.label}`"
          :aria-current="m.key === current ? 'step' : isInView(m) ? 'location' : undefined"
          class="absolute start-1/2 top-0 rounded-full outline-none will-change-transform focus-visible:ring-2 focus-visible:ring-primary motion-safe:[transition:translate_150ms_ease-out,transform_150ms_ease-out,opacity_150ms_ease-out,box-shadow_150ms_ease-out,scale_320ms_cubic-bezier(0.34,1.4,0.64,1)] motion-safe:starting:opacity-0 motion-safe:starting:[scale:0]"
          :class="[
            KIND_CLASS[m.kind],
            SIZE_CLASS[m.size],
            dotOpacity(m, i),
            m.key === current ? 'ring-3 ring-primary/35' : ''
          ]"
          :style="dotStyle(i)"
          @click.stop="reveal(i)"
          @focus="onDotFocus(i)"
          @blur="onDotBlur"
          @keydown="onDotKeydown($event, i)"
        />
      </template>
    </div>
    <UTooltip
      v-if="tooltipMark && activeEl"
      :key="tooltipMark.key"
      :reference="activeEl"
      :text="tooltipMark.label"
      :content="{ side: 'left', sideOffset: 10, updatePositionStrategy: 'always' }"
      open
      disable-hoverable-content
    >
      <template #content>
        <span class="flex max-w-72 items-center gap-1.5 text-xs">
          <span
            class="size-1.5 shrink-0 rounded-full"
            :class="KIND_CLASS[tooltipMark.kind]"
          />
          <span class="shrink-0 text-muted">{{ ROLODEX_KIND_LABEL[tooltipMark.kind] }}</span>
          <span class="truncate text-highlighted">{{ tooltipMark.label }}</span>
        </span>
      </template>
    </UTooltip>
  </nav>
</template>

<script setup lang="ts">
/**
 * Chat Rolodex strip: one dot per mark, tightly stacked at rest. Pointing at
 * the strip fans the stack out around the pointer and magnifies the dots near
 * it, dock style, with the nearest dot's label in a tooltip; clicking jumps
 * there. Dots for the messages on screen are fully opaque.
 *
 * When the stack can't fit at its tightest pitch, small marks drop out first,
 * then medium ones (the size setting doubles as priority).
 */
import {
  computed,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  watch,
  type ComponentPublicInstance
} from 'vue'
import {
  ROLODEX_KIND_CLASS,
  ROLODEX_KIND_LABEL,
  type RolodexDotSize,
  type RolodexMark,
  type RolodexViewRange
} from '@renderer/composables/useChatRolodex'

const props = defineProps<{
  marks: RolodexMark[]
  inView: RolodexViewRange | null
  /** Key of the mark last jumped to, until the reader scrolls away. */
  current: string | null
  hasMoreOlder: boolean
  loadingOlder: boolean
}>()

const emit = defineEmits<{
  (e: 'reveal', mark: RolodexMark): void
  (e: 'loadEarlier'): void
}>()

const KIND_CLASS = ROLODEX_KIND_CLASS

const SIZE_CLASS: Record<RolodexDotSize, string> = {
  small: 'size-1',
  medium: 'size-1.5',
  large: 'size-2'
}

/** Pitch floor at rest; below it lower-priority marks drop out. */
const MIN_PITCH = 3
/** Rest pitch ceiling: the stack stays tight even with room to spare. */
const MAX_REST_PITCH = 7
/** Pitch around the pointer once fanned out: enough to aim at one dot. */
const FAN_PITCH = 16
/** Most the fisheye may magnify spacing at its focus. */
const MAX_DISTORTION = 8
/** Dot growth at the pointer (1 = double size) and how quickly it falls off (px). */
const MAGNIFY = 1.6
const MAGNIFY_RADIUS = 18
/** Resting size of the dot last jumped to. */
const CURRENT_SCALE = 1.5
/** Track clearance top and bottom. */
const EDGE = 6

const trackRef = ref<HTMLElement | null>(null)
const trackHeight = ref(0)
let resizeObserver: ResizeObserver | null = null

onMounted(() => {
  const el = trackRef.value
  if (!el) return
  trackHeight.value = el.clientHeight
  resizeObserver = new ResizeObserver(() => {
    trackHeight.value = el.clientHeight
  })
  resizeObserver.observe(el)
})
onUnmounted(() => resizeObserver?.disconnect())

/** Marks that fit, dropping small then medium ones when the track is crowded. */
const shown = computed<RolodexMark[]>(() => {
  const room = Math.max(0, trackHeight.value - EDGE * 2)
  let list = props.marks
  if (room === 0) return list
  for (const drop of ['small', 'medium'] as const) {
    if (list.length * MIN_PITCH <= room) break
    list = list.filter((m) => m.size !== drop)
  }
  return list
})

/** Pointer y within the track while hovering, or the focused dot's spot. */
const pointerY = ref<number | null>(null)
const focusedIndex = ref<number | null>(null)

const restLayout = computed(() => {
  const n = shown.value.length
  const room = Math.max(0, trackHeight.value - EDGE * 2)
  const pitch = n > 1 ? Math.min(MAX_REST_PITCH, room / (n - 1)) : 0
  const top = (trackHeight.value - pitch * (n - 1)) / 2
  return shown.value.map((_, i) => top + i * pitch)
})

/** Linear fanned-out column the fisheye distorts: as wide as the track allows. */
const fanBase = computed(() => {
  const n = shown.value.length
  const room = Math.max(0, trackHeight.value - EDGE * 2)
  const len = n > 1 ? Math.min(room, FAN_PITCH * (n - 1)) : 0
  const top = (trackHeight.value - len) / 2
  const pitch = n > 1 ? len / (n - 1) : 0
  return { top, end: top + len, pitch, ys: shown.value.map((_, i) => top + i * pitch) }
})

/** Where the fan is focused: the pointer, or the keyboard-focused dot. */
const focusY = computed<number | null>(() => {
  if (pointerY.value !== null) return pointerY.value
  if (focusedIndex.value !== null) return fanBase.value.ys[focusedIndex.value] ?? null
  return null
})

/**
 * Dot centres. At rest: the tight stack. Fanned: the linear column, with a
 * bounded fisheye (Sarkar–Brown) around the focus when the column is still
 * too dense to aim at, so the dots near the pointer spread to FAN_PITCH while
 * the far ones compress and nothing leaves the track.
 */
const positions = computed<number[]>(() => {
  const f0 = focusY.value
  if (f0 === null) return restLayout.value
  const { top, end, pitch, ys } = fanBase.value
  if (pitch >= FAN_PITCH || pitch === 0) return ys
  const d = Math.min(MAX_DISTORTION, FAN_PITCH / pitch - 1)
  const f = Math.min(end, Math.max(top, f0))
  return ys.map((u) => {
    const span = u >= f ? end - f : f - top
    if (span <= 0) return u
    const x = Math.abs(u - f) / span
    const g = ((d + 1) * x) / (d * x + 1)
    return u >= f ? f + g * span : f - g * span
  })
})

const activeIndex = computed<number | null>(() => {
  const y = focusY.value
  if (y === null) return null
  if (focusedIndex.value !== null && pointerY.value === null) return focusedIndex.value
  let best: number | null = null
  let bestDist = Infinity
  positions.value.forEach((p, i) => {
    const dist = Math.abs(p - y)
    if (dist < bestDist) {
      best = i
      bestDist = dist
    }
  })
  return best
})

/** Position on `translate`, magnification on `transform`; `scale` is left to the entrance. */
function dotStyle(i: number): { translate: string; transform: string } {
  const y = positions.value[i] ?? 0
  const f = focusY.value
  const base = shown.value[i]?.key === props.current ? CURRENT_SCALE : 1
  const scale =
    f === null ? base : Math.max(base, 1 + MAGNIFY * Math.exp(-(((y - f) / MAGNIFY_RADIUS) ** 2)))
  return { translate: `-50% calc(-50% + ${y}px)`, transform: `scale(${scale.toFixed(3)})` }
}

function isInView(m: RolodexMark): boolean {
  const r = props.inView
  return !!r && m.messageIndex >= r.first && m.messageIndex <= r.last
}

function dotOpacity(m: RolodexMark, i: number): string {
  if (i === activeIndex.value || m.key === props.current || isInView(m)) return 'opacity-100'
  return 'opacity-50'
}

// ── Tooltip anchor ─────────────────────────────────────────────────────────
const dotEls: (HTMLElement | null)[] = []
function setDotRef(el: Element | ComponentPublicInstance | null, i: number): void {
  dotEls[i] = el instanceof HTMLElement ? el : null
}
const tooltipMark = computed(() =>
  activeIndex.value === null ? null : (shown.value[activeIndex.value] ?? null)
)
const activeEl = shallowRef<HTMLElement | null>(null)
// After render, so a dot that just mounted is in `dotEls`.
watch(
  activeIndex,
  (i) => {
    activeEl.value = i === null ? null : (dotEls[i] ?? null)
  },
  { flush: 'post' }
)

// ── Pointer ───────────────────────────────────────────────────────────────
function onPointerMove(e: PointerEvent): void {
  const el = trackRef.value
  if (!el) return
  pointerY.value = e.clientY - el.getBoundingClientRect().top
}

function onPointerLeave(): void {
  pointerY.value = null
}

function onTrackClick(): void {
  if (activeIndex.value !== null) reveal(activeIndex.value)
}

function reveal(i: number): void {
  const mark = shown.value[i]
  if (mark) emit('reveal', mark)
}

// ── Keyboard (roving tab stop) ─────────────────────────────────────────────
/** The one tabbable dot: the focused one, else the first on screen. */
const tabStop = computed(() => {
  if (focusedIndex.value !== null) return focusedIndex.value
  const at = shown.value.findIndex((m) => isInView(m))
  return at >= 0 ? at : Math.max(0, shown.value.length - 1)
})

function onDotFocus(i: number): void {
  focusedIndex.value = i
}

function onDotBlur(): void {
  focusedIndex.value = null
}

function onDotKeydown(e: KeyboardEvent, i: number): void {
  let next: number | null = null
  if (e.key === 'ArrowDown') next = i + 1
  else if (e.key === 'ArrowUp') next = i - 1
  else if (e.key === 'Home') next = 0
  else if (e.key === 'End') next = shown.value.length - 1
  if (next === null) return
  e.preventDefault()
  const clamped = Math.min(shown.value.length - 1, Math.max(0, next))
  dotEls[clamped]?.focus()
}
</script>
