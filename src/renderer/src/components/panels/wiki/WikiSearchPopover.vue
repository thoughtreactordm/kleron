<template>
  <UModal
    :open="open"
    title="Search wiki"
    :ui="{ content: 'max-w-2xl' }"
    @update:open="onOpenChange"
  >
    <template #body>
      <div class="flex flex-col gap-3">
        <UInput
          ref="inputRef"
          v-model="query"
          aria-label="Search wiki docs and board cards"
          icon="i-lucide-search"
          placeholder="Search wiki docs and board cards…"
          size="lg"
          autofocus
          :loading="searching"
          @keydown.down.prevent="moveSelection(1)"
          @keydown.up.prevent="moveSelection(-1)"
          @keydown.enter.prevent="openSelected"
          @keydown.esc.prevent="close"
        />

        <div class="min-h-0 max-h-80 overflow-y-auto">
          <p
            v-if="!query.trim()"
            class="type-supporting text-dimmed px-1 py-6 text-center"
          >
            Type to search the vault.
          </p>
          <p
            v-else-if="!searching && results.length === 0"
            class="type-supporting text-dimmed px-1 py-6 text-center"
          >
            No matches for “{{ query.trim() }}”.
          </p>

          <ul
            v-else
            class="flex flex-col gap-0.5"
          >
            <li
              v-for="(result, i) in results"
              :key="result.name"
            >
              <button
                type="button"
                class="w-full text-left rounded-md px-3 py-2 transition-colors flex flex-col gap-0.5"
                :class="
                  i === selected
                    ? 'bg-accented/75 text-highlighted'
                    : 'hover:bg-accented/75 text-muted'
                "
                @click="openResult(result)"
                @mousemove="selected = i"
              >
                <span class="flex items-center gap-2 min-w-0">
                  <UIcon
                    :name="iconFor(result)"
                    class="size-4 shrink-0 text-dimmed"
                  />
                  <span class="truncate type-item-title text-default">{{ result.title }}</span>
                  <span class="truncate type-supporting text-dimmed">{{ result.name }}</span>
                </span>
                <span
                  v-if="result.excerpt"
                  class="truncate type-supporting text-dimmed pl-6"
                >
                  {{ result.excerpt }}
                </span>
              </button>
            </li>
          </ul>
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { ref, watch, nextTick } from 'vue'
import type { WikiSearchResult } from '@shared/wiki'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { useWikiIndex } from '@renderer/composables/useWikiIndex'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ 'update:open': [value: boolean] }>()

const { openWiki } = useWikiPanel()
const wikiIndex = useWikiIndex()

const query = ref('')
const results = ref<WikiSearchResult[]>([])
const selected = ref(0)
const searching = ref(false)

let debounceTimer: ReturnType<typeof setTimeout> | null = null
// Guards against a slow earlier query landing after a newer one.
let queryToken = 0

function onOpenChange(value: boolean): void {
  emit('update:open', value)
}

function close(): void {
  emit('update:open', false)
}

// Reset state each time the popover opens so it never shows stale results.
watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      query.value = ''
      results.value = []
      selected.value = 0
      searching.value = false
    } else if (debounceTimer) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
  }
)

watch(query, (q) => {
  if (debounceTimer) clearTimeout(debounceTimer)
  const trimmed = q.trim()
  if (!trimmed) {
    results.value = []
    searching.value = false
    return
  }
  searching.value = true
  debounceTimer = setTimeout(() => void runSearch(trimmed), 180)
})

async function runSearch(q: string): Promise<void> {
  const token = ++queryToken
  try {
    const hits = await window.api.wikiSearch(q)
    if (token !== queryToken) return // a newer query superseded this one
    results.value = hits
    selected.value = 0
  } catch (err) {
    console.warn('[wiki:search] search failed', err)
    if (token === queryToken) results.value = []
  } finally {
    if (token === queryToken) searching.value = false
  }
}

function moveSelection(delta: number): void {
  if (results.value.length === 0) return
  const next = selected.value + delta
  selected.value = Math.max(0, Math.min(results.value.length - 1, next))
}

function openSelected(): void {
  const result = results.value[selected.value]
  if (result) openResult(result)
}

function openResult(result: WikiSearchResult): void {
  const path = pathForResult(result)
  if (path) openWiki(path)
  close()
}

/** Resolve a search hit's name to its absolute on-disk path via the index. */
function pathForResult(result: WikiSearchResult): string | null {
  const entry = wikiIndex.entryFor(result.name)
  if (entry) return wikiIndex.pathForEntry(entry)
  return null
}

function iconFor(result: WikiSearchResult): string {
  const entry = wikiIndex.entryFor(result.name)
  return entry?.kind === 'card' ? 'i-lucide-square-kanban' : 'i-lucide-file-text'
}

// Keep the focus in the input when the modal opens (autofocus can miss on the
// first paint inside a teleported modal).
const inputRef = ref<{ inputRef?: HTMLInputElement } | null>(null)
watch(
  () => props.open,
  async (isOpen) => {
    if (!isOpen) return
    await nextTick()
    inputRef.value?.inputRef?.focus?.()
  }
)
</script>
