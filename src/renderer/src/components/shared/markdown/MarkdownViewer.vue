<template>
  <div
    ref="scrollEl"
    class="min-w-0 flex-1 overflow-auto"
  >
    <article
      ref="contentEl"
      class="wiki-prose mx-auto max-w-3xl px-6 py-6"
      @click="onContentClick"
      @keydown.enter="onContentClick"
      v-html="html"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { WikilinkResolver } from '@renderer/utils/markdownWikilink'
import { currentTheme } from '@renderer/utils/shiki'
import { renderWikiMarkdown, syncWikiMarkdownTheme } from '@renderer/utils/markdownWikilink'

const props = withDefaults(
  defineProps<{
    content: string
    wikilinkResolver?: WikilinkResolver
    /**
     * Reset scroll to the top when the rendered content changes. Consumers that
     * restore their own scroll position (e.g. the wiki reader) set this false so
     * the reset doesn't clobber the restored offset.
     */
    autoResetScroll?: boolean
  }>(),
  { wikilinkResolver: undefined, autoResetScroll: true }
)

const emit = defineEmits<{
  'wikilink-click': [target: string, meta: { heading?: string; ctrlKey: boolean }]
}>()

const scrollEl = ref<HTMLElement | null>(null)
const contentEl = ref<HTMLElement | null>(null)

const html = computed(() => renderWikiMarkdown(props.content, props.wikilinkResolver))

const rebuildKey = ref(0)

defineExpose({
  contentEl,
  scrollEl,
  rebuildKey
})

void syncWikiMarkdownTheme()

watch(currentTheme, () => {
  void syncWikiMarkdownTheme()
})

watch(html, () => {
  rebuildKey.value++
  if (!props.autoResetScroll) return
  void nextTick(() => {
    if (scrollEl.value) scrollEl.value.scrollTop = 0
  })
})

function onContentClick(event: MouseEvent | KeyboardEvent): void {
  const el = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-wikilink-target]')
  if (!el) return
  event.preventDefault()

  const target = el.getAttribute('data-wikilink-target')
  if (!target) return

  const heading = el.getAttribute('data-wikilink-heading') ?? undefined
  const ctrlKey = (event as MouseEvent).ctrlKey || (event as MouseEvent).metaKey

  emit('wikilink-click', target, { heading, ctrlKey })
}
</script>
