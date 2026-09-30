<template>
  <nav
    class="wiki-toc shrink-0 w-56 overflow-hidden border-l border-default"
    aria-label="Table of contents"
  >
    <!-- Fixed-width inner so content never reflows while the rail animates -->
    <div class="w-56 h-full overflow-auto px-3 py-4">
      <p class="type-supporting text-dimmed uppercase tracking-wide mb-2 px-2">On this page</p>
      <ul
        v-if="headings.length > 0"
        class="flex flex-col gap-0.5"
      >
        <li
          v-for="h in headings"
          :key="h.id"
        >
          <UTooltip
            :text="h.text"
            :content="{ side: 'left' }"
          >
            <button
              type="button"
              class="wiki-toc__item block w-full text-left truncate rounded px-2 py-1 type-supporting transition-colors hover:bg-elevated"
              :class="[
                h.id === activeId ? 'text-primary font-medium bg-elevated/60' : 'text-muted',
                h.level === 2 ? 'pl-4' : h.level === 3 ? 'pl-6' : ''
              ]"
              @click="scrollTo(h.id)"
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
    </div>
  </nav>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, watch, nextTick } from 'vue'

interface TocHeading {
  id: string
  text: string
  level: number
}

const props = defineProps<{
  /** The rendered-content container to scan for h1–h3 + scroll-spy against. */
  container: HTMLElement | null
  /** Bumped by the parent whenever content/theme re-renders, to rebuild. */
  rebuildKey: number
}>()

const headings = ref<TocHeading[]>([])
const activeId = ref<string>('')

let observer: IntersectionObserver | null = null
const visible = new Map<string, boolean>()

function slugify(text: string, index: number): string {
  const base = text
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-')
  return base ? `wiki-h-${base}-${index}` : `wiki-h-${index}`
}

function disconnect(): void {
  observer?.disconnect()
  observer = null
  visible.clear()
}

function rebuild(): void {
  disconnect()
  const root = props.container
  if (!root) {
    headings.value = []
    return
  }

  const nodes = Array.from(root.querySelectorAll<HTMLElement>('h1, h2, h3'))
  const list: TocHeading[] = nodes.map((el, i) => {
    if (!el.id) el.id = slugify(el.textContent ?? '', i)
    return {
      id: el.id,
      text: el.textContent?.trim() ?? '',
      level: Number(el.tagName.slice(1))
    }
  })
  headings.value = list

  if (list.length === 0) return
  activeId.value = list[0].id

  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        visible.set(entry.target.id, entry.isIntersecting)
      }
      // First currently-visible heading in document order wins.
      const firstVisible = list.find((h) => visible.get(h.id))
      if (firstVisible) {
        activeId.value = firstVisible.id
      }
    },
    { root, rootMargin: '0px 0px -70% 0px', threshold: 0 }
  )
  for (const node of nodes) observer.observe(node)
}

function scrollTo(id: string): void {
  const el = props.container?.querySelector<HTMLElement>(`#${CSS.escape(id)}`)
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    activeId.value = id
  }
}

watch(
  () => [props.container, props.rebuildKey] as const,
  () => {
    void nextTick(rebuild)
  },
  { immediate: true }
)

onBeforeUnmount(disconnect)
</script>
