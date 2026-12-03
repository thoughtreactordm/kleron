<template>
  <nav
    class="h-full overflow-auto px-3 py-4"
    aria-label="Table of contents"
  >
    <p class="type-supporting text-dimmed uppercase tracking-wide mb-2 px-2">On this page</p>
    <ul
      v-if="shown.length > 0"
      class="flex flex-col gap-0.5"
    >
      <li
        v-for="(h, i) in shown"
        :key="h.id"
      >
        <UTooltip
          :text="h.text"
          :content="{ side: 'left' }"
        >
          <button
            type="button"
            class="block w-full text-left truncate rounded px-2 py-1 type-supporting transition-colors hover:bg-elevated"
            :class="[
              i === shownActive ? 'text-primary font-medium bg-elevated/60' : 'text-muted',
              INDENT[h.depth] ?? INDENT[INDENT.length - 1]
            ]"
            @click="scrollTo(i)"
          >
            {{ h.text }}
          </button>
        </UTooltip>
      </li>
    </ul>
    <p
      v-else
      class="type-supporting text-dimmed px-2 italic"
    >
      No headings
    </p>
  </nav>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch, nextTick } from 'vue'

interface TocHeading {
  id: string
  text: string
  /** Nesting below the shallowest configured level (0 = top). */
  depth: number
}

const props = withDefaults(
  defineProps<{
    /** The rendered-content container to scan for headings. */
    container: HTMLElement | null
    /**
     * Headings supplied by the parent instead of scanned from `container` —
     * for views with no heading elements, like a source editor. The parent
     * then owns scroll-spy (`active`) and scrolling (`navigate`).
     */
    headings?: { text: string; level: number }[] | null
    /** Index into `headings` of the current one, when `headings` is given. */
    active?: number
    /** The scrolling ancestor to scroll-spy against; defaults to `container`. */
    scrollRoot?: HTMLElement | null
    /** Bumped by the parent whenever content/theme re-renders, to rebuild. */
    rebuildKey: number
    /** Heading levels to list, shallowest first. */
    levels?: number[]
    /** IntersectionObserver root margin — the band that counts as "current". */
    rootMargin?: string
  }>(),
  {
    scrollRoot: null,
    headings: null,
    active: -1,
    levels: () => [1, 2, 3],
    rootMargin: '0px 0px -70% 0px'
  }
)

const emit = defineEmits<{
  /** A supplied heading was clicked; the index is into the `headings` prop. */
  navigate: [index: number]
}>()

const INDENT = ['', 'pl-4', 'pl-6', 'pl-8']

const scanned = ref<TocHeading[]>([])
const activeIndex = ref(-1)

// Heading elements are tracked here rather than tagged with ids: the container
// may be a live ProseMirror DOM, which must not be mutated behind TipTap's back.
let elements: HTMLElement[] = []
let observer: IntersectionObserver | null = null
const visible = new Set<Element>()

function disconnect(): void {
  observer?.disconnect()
  observer = null
  visible.clear()
}

function rebuild(): void {
  disconnect()
  const root = props.container
  if (!root) {
    elements = []
    scanned.value = []
    return
  }

  const top = Math.min(...props.levels)
  const selector = props.levels.map((l) => `h${l}`).join(', ')
  elements = Array.from(root.querySelectorAll<HTMLElement>(selector))
  scanned.value = elements.map((el, i) => {
    const text = headingText(el)
    return { id: `${i}:${text}`, text, depth: Number(el.tagName.slice(1)) - top }
  })

  if (elements.length === 0) {
    activeIndex.value = -1
    return
  }
  if (activeIndex.value < 0 || activeIndex.value >= elements.length) activeIndex.value = 0

  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target)
        else visible.delete(entry.target)
      }
      // First currently-visible heading in document order wins.
      const first = elements.findIndex((el) => visible.has(el))
      if (first >= 0) activeIndex.value = first
    },
    { root: props.scrollRoot ?? root, rootMargin: props.rootMargin, threshold: 0 }
  )
  for (const el of elements) observer.observe(el)
}

// Supplied headings are filtered to `levels` for display, so keep each one's
// index into the prop for `navigate` and for mapping `active`.
const supplied = computed(() => {
  if (!props.headings) return null
  const top = Math.min(...props.levels)
  return props.headings.flatMap((h, index) =>
    props.levels.includes(h.level)
      ? [{ id: `${index}:${h.text}`, text: h.text, depth: h.level - top, index }]
      : []
  )
})

const shown = computed<TocHeading[]>(() => supplied.value ?? scanned.value)

const shownActive = computed(() => {
  if (!supplied.value) return activeIndex.value
  // The last listed heading at or before the parent's current one.
  let found = supplied.value.length > 0 ? 0 : -1
  supplied.value.forEach((h, i) => {
    if (h.index <= props.active) found = i
  })
  return found
})

function scrollTo(index: number): void {
  if (supplied.value) {
    const h = supplied.value[index]
    if (h) emit('navigate', h.index)
    return
  }
  const el = elements[index]
  if (!el?.isConnected) return
  el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  activeIndex.value = index
}

/**
 * A heading's label, without anything a host mounted into it and marked
 * `data-toc-skip` (the Wiki's spec chips).
 */
function headingText(el: HTMLElement): string {
  if (!el.querySelector('[data-toc-skip]')) return el.textContent?.trim() ?? ''
  const copy = el.cloneNode(true) as HTMLElement
  for (const skip of copy.querySelectorAll('[data-toc-skip]')) skip.remove()
  return copy.textContent?.trim() ?? ''
}

watch(
  () => [props.container, props.scrollRoot, props.rebuildKey] as const,
  ([container], prev) => {
    // A new document starts at its top heading; a rebuild of the same one
    // (an edit, a re-render) keeps the current highlight.
    if (container !== prev?.[0]) activeIndex.value = -1
    void nextTick(rebuild)
  },
  { immediate: true }
)

onBeforeUnmount(disconnect)
</script>
