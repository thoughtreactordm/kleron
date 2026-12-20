<template>
  <div class="flex flex-col gap-0.5">
    <UButton
      v-for="hit in visible"
      :key="hit.name"
      variant="ghost"
      color="neutral"
      size="xs"
      block
      :disabled="hit.deleted"
      :ui="{ base: 'items-start justify-start gap-1.5 px-1' }"
      v-bind="auxOpenListeners((intent) => openDoc(hit.name, intent))"
      @click="openDoc(hit.name)"
    >
      <UIcon
        :name="hit.deleted ? 'i-tabler-file-x' : 'i-tabler-file-text'"
        class="mt-0.5 size-3.5 shrink-0 text-muted"
      />
      <span class="flex min-w-0 flex-1 flex-col text-left">
        <span
          class="type-item-title truncate"
          :class="hit.deleted ? 'text-dimmed line-through' : 'text-default'"
        >
          {{ hit.title }}
        </span>
        <span
          v-if="hit.excerpt"
          class="type-supporting line-clamp-2 font-normal text-dimmed"
        >
          {{ hit.excerpt }}
        </span>
      </span>
    </UButton>

    <KleronListFooter
      v-model:expanded="expanded"
      :hidden-count="hiddenCount"
      :clipped="spec.clipped"
      noun="hits"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * `wiki_search` result: the best hits with their excerpts, the rest one click
 * away. Titles read the live index; clipped hits have only their name.
 */
import { computed, ref } from 'vue'
import type { WidgetSpec } from '@renderer/utils/kleronToolWidget'
import KleronListFooter from './KleronListFooter.vue'
import { useWikiIndex } from '@renderer/composables/useWikiIndex'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { auxOpenListeners } from '@renderer/utils/auxOpen'

const props = defineProps<{
  spec: Extract<WidgetSpec, { kind: 'doc-hits' }>
}>()

const PREVIEW_ROWS = 5

const wikiIndex = useWikiIndex()
const { openDoc } = useWikiPanel()

const expanded = ref(false)

const hits = computed(() => {
  void wikiIndex.entries.value
  const loaded = wikiIndex.ready.value
  return props.spec.hits.map((hit) => {
    const entry = wikiIndex.entryFor(hit.name)
    const live = entry?.kind === 'wiki' ? entry : null
    return {
      name: hit.name,
      title: live?.title ?? hit.title ?? hit.name,
      excerpt: hit.excerpt,
      // Gone from a loaded index; unknown while it loads.
      deleted: loaded && !live
    }
  })
})

const visible = computed(() => (expanded.value ? hits.value : hits.value.slice(0, PREVIEW_ROWS)))

const hiddenCount = computed(() => hits.value.length - visible.value.length)
</script>
