<template>
  <div class="px-2 pb-1">
    <UInput
      ref="inputRef"
      v-model="query"
      aria-label="Search pins"
      icon="i-lucide-search"
      placeholder="Search pins"
      size="xs"
      class="w-full"
      :loading="searching"
      @keydown.down.prevent="moveSelection(1)"
      @keydown.up.prevent="moveSelection(-1)"
      @keydown.enter.prevent="openSelected"
      @keydown.escape.prevent="query = ''"
    >
      <template
        v-if="query"
        #trailing
      >
        <UButton
          icon="i-lucide-x"
          size="xs"
          color="neutral"
          variant="link"
          aria-label="Clear search"
          @click="query = ''"
        />
      </template>
    </UInput>
  </div>

  <template v-if="terms.length > 0">
    <p
      v-if="proseStore.pins.length === 0"
      class="type-supporting text-dimmed px-3 py-4 text-center"
    >
      Pin a folder to search its docs.
    </p>
    <p
      v-else-if="!searching && results.length === 0"
      class="type-supporting text-dimmed px-3 py-4 text-center"
    >
      No matches for “{{ query.trim() }}”.
    </p>
    <ul
      v-else
      class="flex flex-col gap-0.5 px-1"
    >
      <li
        v-for="(result, i) in results"
        :key="result.path"
      >
        <button
          type="button"
          class="w-full text-left rounded-md px-2 py-1.5 transition-colors flex flex-col gap-0.5"
          :class="i === selected ? 'bg-elevated' : 'hover:bg-elevated/60'"
          :title="result.path"
          @click="openResult(result)"
          @mousemove="selected = i"
        >
          <span class="flex items-center gap-1.5 min-w-0">
            <UIcon
              name="i-lucide-file-text"
              class="size-3.5 shrink-0 text-dimmed"
            />
            <span class="truncate type-item-title text-default">{{ result.title }}</span>
          </span>
          <span class="truncate type-supporting text-dimmed">{{ breadcrumb(result) }}</span>
          <span
            v-if="result.excerpt"
            class="line-clamp-2 type-supporting text-muted"
          >
            <span
              v-for="(run, j) in highlightTerms(result.excerpt, terms)"
              :key="j"
              :class="run.match && 'bg-primary/15 text-highlighted rounded-xs'"
              >{{ run.text }}</span
            >
          </span>
        </button>
      </li>
    </ul>
  </template>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { ProseSearchResult } from '@shared/prose'
import { highlightTerms, searchTerms } from '@shared/textSearch'
import { useProseStore } from '@renderer/stores/prose'
import { useProseFiles } from '@renderer/composables/useProseFiles'
import { notifyError } from '@renderer/utils/notifyError'

/** Search across pinned folders (WS27-7). The navigator hides its sections while `query` has text. */
const query = defineModel<string>('query', { required: true })
const props = defineProps<{ pinLabels: Record<string, string> }>()

const proseStore = useProseStore()
const { openDoc } = useProseFiles()

const terms = computed(() => searchTerms(query.value))
const results = ref<ProseSearchResult[]>([])
const selected = ref(0)
const searching = ref(false)

let debounceTimer: ReturnType<typeof setTimeout> | undefined
// Guards against a slow earlier query landing after a newer one.
let queryToken = 0
let inFlight = false

function schedule(): void {
  clearTimeout(debounceTimer)
  queryToken++
  // A blank query stops main's walk now rather than when the debounce fires.
  if (inFlight) {
    window.api.proseSearch('').catch(() => {
      // Nothing waits on the answer, so a failed cancel has no one to tell.
    })
  }
  const q = query.value.trim()
  if (!q || proseStore.pins.length === 0) {
    results.value = []
    searching.value = false
    return
  }
  searching.value = true
  debounceTimer = setTimeout(() => void runSearch(q), 150)
}

watch(query, schedule)
// Pinning or unpinning a folder changes what a live query covers.
watch(() => proseStore.pins.map((p) => `${p.rootId}:${p.relPath}`).join('\n'), schedule)

async function runSearch(q: string): Promise<void> {
  const token = ++queryToken
  inFlight = true
  try {
    const hits = await window.api.proseSearch(q)
    if (token !== queryToken || hits === null) return
    results.value = hits
    selected.value = 0
  } catch (err) {
    if (token !== queryToken) return
    results.value = []
    notifyError({ title: 'Search failed', error: err })
  } finally {
    if (token === queryToken) {
      inFlight = false
      searching.value = false
    }
  }
}

/** Pin label, then the folders between the pin and the doc. */
function breadcrumb(result: ProseSearchResult): string {
  const pin = proseStore.pins.find((p) => p.id === result.pinId)
  const label = props.pinLabels[result.pinId] ?? 'Pinned folder'
  if (!pin) return label
  const rel = pin.relPath ? result.ref.relPath.slice(pin.relPath.length + 1) : result.ref.relPath
  return [label, ...rel.split('/').slice(0, -1)].join(' / ')
}

function moveSelection(delta: number): void {
  if (results.value.length === 0) return
  selected.value = Math.max(0, Math.min(results.value.length - 1, selected.value + delta))
}

function openSelected(): void {
  const result = results.value[selected.value]
  if (result) void openResult(result)
}

async function openResult(result: ProseSearchResult): Promise<void> {
  try {
    await openDoc(result.path)
  } catch (err) {
    notifyError({
      title: `Couldn't open ${result.title}`,
      description: `${err instanceof Error ? err.message : 'Unknown error'}. It may have been moved or deleted; search again.`
    })
    return
  }
  const tab = proseStore.findByPath(result.path)
  if (tab) proseStore.revealMatch = { tabId: tab.id, terms: terms.value }
}

// Ctrl+Shift+F and the palette entry.
const inputRef = ref<{ inputRef?: HTMLInputElement } | null>(null)
watch(
  () => proseStore.searchFocusRequested,
  async (requested) => {
    if (!requested) return
    proseStore.searchFocusRequested = false
    await nextTick()
    inputRef.value?.inputRef?.focus()
    inputRef.value?.inputRef?.select()
  },
  { immediate: true }
)
</script>
