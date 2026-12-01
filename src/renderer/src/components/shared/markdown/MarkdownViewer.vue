<template>
  <div
    ref="scrollEl"
    class="min-w-0 flex-1 overflow-auto"
  >
    <!-- eslint-disable-next-line kleron-a11y/no-static-element-interactions -- delegated clicks on links in rendered markdown; a focused link's Enter fires the same click -->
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
import { renderWikiMarkdown } from '@renderer/utils/markdown'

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

// Highlighting follows the theme through useThemeSync's syncMarkdownTheme.
const html = computed(() => renderWikiMarkdown(props.content, props.wikilinkResolver))

const rebuildKey = ref(0)

defineExpose({
  contentEl,
  scrollEl,
  rebuildKey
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
