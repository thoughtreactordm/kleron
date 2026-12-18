<template>
  <div class="flex flex-col gap-1">
    <div class="flex items-center gap-1.5 px-1">
      <UIcon
        :name="deleted ? 'i-lucide-file-x' : 'i-lucide-file-text'"
        class="size-3.5 shrink-0 text-muted"
      />
      <span
        class="type-item-title min-w-0 flex-1 truncate"
        :class="deleted ? 'text-dimmed line-through' : 'text-highlighted'"
      >
        {{ title }}
      </span>
      <UBadge
        v-for="tag in tags"
        :key="tag"
        :label="`#${tag}`"
        variant="subtle"
        color="neutral"
        size="sm"
        class="shrink-0"
      />
      <UBadge
        v-if="deleted"
        label="Deleted"
        variant="subtle"
        color="neutral"
        size="sm"
        class="shrink-0"
      />
      <UButton
        v-else
        label="Open"
        icon="i-lucide-external-link"
        variant="ghost"
        color="neutral"
        size="xs"
        class="shrink-0"
        v-bind="auxOpenListeners((intent) => openDoc(spec.name, intent))"
        @click="openDoc(spec.name)"
      />
    </div>
    <div
      v-if="excerptHtml"
      class="chat-markdown max-h-40 overflow-hidden px-1 text-sm leading-relaxed mask-b-from-60%"
      v-html="excerptHtml"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * `wiki_read` / `wiki_create` / `wiki_update` result: the doc's title, tags and
 * the top of its body, rendered by the chat markdown pipeline. A clipped result
 * carries only the name, so the body is read from disk.
 */
import { computed, onMounted, ref } from 'vue'
import type { WikiDoc } from '@shared/wiki'
import { docExcerpt, docSnapshotOf, type WidgetSpec } from '@renderer/utils/kleronToolWidget'
import { renderMarkdownPlain } from '@renderer/utils/markdown'
import { useWikiIndex } from '@renderer/composables/useWikiIndex'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { auxOpenListeners } from '@renderer/utils/auxOpen'

const props = defineProps<{
  spec: Extract<WidgetSpec, { kind: 'doc' }>
}>()

const MAX_TAGS = 3

const wikiIndex = useWikiIndex()
const { openDoc } = useWikiPanel()

const fetched = ref<WikiDoc | null>(null)

onMounted(async () => {
  if (props.spec.snapshot) return
  try {
    fetched.value = await window.api.wikiRead(props.spec.name)
  } catch {
    // Render-time read: the widget falls back to the title alone.
  }
})

/** The live index entry; reading `entries` keeps this reactive to index refreshes. */
const entry = computed(() => {
  void wikiIndex.entries.value
  const e = wikiIndex.entryFor(props.spec.name)
  return e?.kind === 'wiki' ? e : null
})

const snapshot = computed(
  () => props.spec.snapshot ?? (fetched.value ? docSnapshotOf(fetched.value) : undefined)
)

const title = computed(() => entry.value?.title ?? snapshot.value?.title ?? props.spec.name)

const tags = computed(() => snapshot.value?.tags?.slice(0, MAX_TAGS) ?? [])

/** Gone from a loaded index; unknown while it loads. */
const deleted = computed(() => wikiIndex.ready.value && !entry.value)

const excerptHtml = computed(() => {
  const body = snapshot.value?.body
  const text = body ? docExcerpt(body, title.value) : ''
  return text ? renderMarkdownPlain(text) : ''
})
</script>
