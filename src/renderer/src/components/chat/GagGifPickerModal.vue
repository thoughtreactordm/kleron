<template>
  <UPopover
    :open="open"
    :content="{ side: 'top', align: 'end', sideOffset: 10 }"
    :ui="{ content: 'w-[min(52rem,calc(100vw-2rem))]' }"
    @update:open="$emit('update:open', $event)"
  >
    <template #default>
      <slot />
    </template>

    <template #content>
      <div class="max-h-[min(42rem,70vh)] overflow-hidden rounded-[var(--ui-radius)]">
        <div class="flex items-center justify-between border-b border-default px-4 py-3">
          <div>
            <p class="text-sm font-semibold text-default">Select Gag GIF</p>
            <p class="text-xs text-muted">Search by phrase, then send the GIF as visual context.</p>
          </div>
          <span class="text-[11px] uppercase tracking-wide text-muted">Powered by GIPHY</span>
        </div>

        <div class="space-y-4 p-4">
          <div class="flex items-end gap-2">
            <UFormField
              label="Phrase"
              description="This phrase and the GIF metadata will be sent with the message."
              class="flex-1"
            >
              <UInput
                v-model="query"
                autofocus
                placeholder='e.g. "do it", "this is fine", "deal with it"'
                class="w-full"
                :disabled="loading"
                @keydown.enter.prevent="runSearch"
              />
            </UFormField>
            <UButton
              icon="i-lucide-search"
              label="Search"
              :loading="loading"
              :disabled="!query.trim()"
              @click="runSearch"
            />
          </div>

          <div
            v-if="error"
            class="rounded-[var(--ui-radius)] border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-default"
          >
            {{ error }}
          </div>

          <div
            v-if="!loading && results.length === 0 && hasSearched"
            class="rounded-[var(--ui-radius)] border border-default bg-elevated/40 px-3 py-8 text-center text-sm text-muted"
          >
            No matches. Try a broader phrase.
          </div>

          <div
            v-else-if="!hasSearched"
            class="rounded-[var(--ui-radius)] border border-default bg-elevated/40 px-3 py-8 text-center text-sm text-muted"
          >
            Search for a phrase, then pick the GIF that should visually stand in for that message.
          </div>

          <div
            v-else
            class="grid max-h-[50vh] grid-cols-2 gap-3 overflow-y-auto pr-1 md:grid-cols-3 lg:grid-cols-4"
          >
            <button
              v-for="item in results"
              :key="item.id"
              class="group overflow-hidden rounded-[var(--ui-radius)] border border-default bg-elevated text-left transition hover:border-primary/50 hover:bg-accented"
              @click="select(item)"
            >
              <img
                :src="item.previewUrl"
                :alt="item.query"
                class="h-36 w-full bg-muted object-cover"
                loading="lazy"
              />
              <div class="p-3">
                <p class="line-clamp-1 text-xs text-muted">{{ item.query }}</p>
              </div>
            </button>
          </div>
        </div>
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'

import { useGagGifSearch } from '@renderer/composables/useGagGifSearch'
import type { ChatGagGif } from '@renderer/types'

const props = defineProps<{
  open: boolean
  initialQuery?: string
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  select: [value: ChatGagGif]
}>()

const query = ref('')
const hasSearched = ref(false)
const { loading, error, results, search, clear } = useGagGifSearch()

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      query.value = props.initialQuery?.trim() || query.value
      return
    }
    hasSearched.value = false
    clear()
  }
)

watch(
  () => props.initialQuery,
  (value) => {
    if (!props.open || query.value.trim()) return
    query.value = value?.trim() || ''
  }
)

async function runSearch(): Promise<void> {
  hasSearched.value = true
  await search(query.value)
}

function select(item: ChatGagGif): void {
  emit('select', item)
  emit('update:open', false)
}
</script>
