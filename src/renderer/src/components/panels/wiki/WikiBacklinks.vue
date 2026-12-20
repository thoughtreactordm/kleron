<template>
  <!-- Capped so a long list can't push the article off the panel; the list
       scrolls under the fixed count, and the scroll doesn't chain to the page. -->
  <section
    class="wiki-backlinks flex max-h-[250px] shrink-0 flex-col border-t border-default px-6 py-4"
    aria-label="Backlinks"
  >
    <div class="flex shrink-0 items-center gap-2 mb-2">
      <UIcon
        name="i-tabler-link"
        class="size-4 text-dimmed"
      />
      <h2 class="type-supporting font-medium text-muted">
        {{ backlinks.length }} {{ backlinks.length === 1 ? 'backlink' : 'backlinks' }}
      </h2>
    </div>

    <p
      v-if="!loading && backlinks.length === 0"
      class="type-supporting text-dimmed"
    >
      No other documents link here yet.
    </p>

    <ul
      v-else
      class="flex min-h-0 flex-col gap-1.5 overflow-y-auto overscroll-contain"
    >
      <li
        v-for="bl in backlinks"
        :key="bl.source.id"
      >
        <button
          type="button"
          class="group flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-elevated"
          v-bind="auxOpenListeners((intent) => onAuxOpen(bl, intent))"
          @click="onClick(bl.source.path, bl.source.title)"
        >
          <UIcon
            :name="bl.source.kind === 'card' ? 'i-tabler-layout-kanban' : 'i-tabler-file-text'"
            class="mt-0.5 size-4 shrink-0 text-dimmed group-hover:text-primary"
          />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm text-default group-hover:text-primary">
              {{ bl.source.title }}
            </span>
            <span
              v-if="bl.links[0]?.raw"
              class="block truncate type-supporting text-dimmed"
            >
              {{ bl.links[0].raw }}
            </span>
          </span>
        </button>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { useIpcListener } from '@renderer/composables/useIpcListener'
import type { WikiBacklink } from '@shared/wiki'
import { onlyShown } from '@renderer/composables/spaceScope'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { auxOpenListeners, type OpenIntent } from '@renderer/utils/auxOpen'

const props = defineProps<{
  /** Resolution target for the current doc (filename base / title / ULID). */
  target: string
}>()

const emit = defineEmits<{
  navigate: [path: string, title?: string]
}>()

const backlinks = ref<WikiBacklink[]>([])
const loading = ref(false)

async function load(): Promise<void> {
  const target = props.target?.trim()
  if (!target) {
    backlinks.value = []
    return
  }
  loading.value = true
  try {
    backlinks.value = await window.api.wikiGetBacklinks(target)
  } catch (err) {
    console.warn('[wiki:backlinks] could not load backlinks', err)
    backlinks.value = []
  } finally {
    loading.value = false
  }
}

function onClick(path: string, title?: string): void {
  if (path) emit('navigate', path, title)
}

const { openWiki } = useWikiPanel()

/** Middle-click (Q5) keeps this doc open: the backlink opens in its own tab or panel. */
function onAuxOpen(bl: WikiBacklink, intent: OpenIntent): void {
  if (bl.source.path && bl.source.kind !== 'card') {
    openWiki(bl.source.path, { newPanel: intent.newPanel })
  }
}

watch(
  () => props.target,
  () => void load(),
  { immediate: true }
)

// Backlinks shift as docs/cards are edited or created.
useIpcListener(
  window.api.onWikiChanged,
  onlyShown(() => void load())
)
useIpcListener(
  window.api.onKanbanChanged,
  onlyShown(() => void load())
)
</script>
