<template>
  <div
    v-if="segments.some((part) => part.style)"
    ref="layer"
    aria-hidden="true"
    class="composer-markdown pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap wrap-break-word"
    :class="textarea.className"
    :style="{ width }"
  >
    <span
      v-for="(part, i) in segments"
      :key="i"
      :class="part.style"
      v-text="part.text"
    />
    <br v-if="draft.endsWith('\n')" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUpdated, ref } from 'vue'
import { useEventListener, useResizeObserver } from '@vueuse/core'
import { composerSegments } from '@renderer/utils/composerMarkdown'

const props = defineProps<{ textarea: HTMLTextAreaElement; draft: string }>()
const segments = computed(() => composerSegments(props.draft))
const layer = ref<HTMLDivElement>()
const width = ref<string>()

function syncScroll(): void {
  if (!layer.value) return
  layer.value.scrollTop = props.textarea.scrollTop
  layer.value.scrollLeft = props.textarea.scrollLeft
}

// The content box excludes the scrollbar and keeps subpixel widths at page zoom.
useResizeObserver(
  () => props.textarea,
  ([entry]) => {
    if (entry) width.value = entry.contentRect.width + 'px'
  }
)
useEventListener(() => props.textarea, 'scroll', syncScroll)
onMounted(syncScroll)
onUpdated(syncScroll)
</script>

<style scoped>
/* Preserve currentColor for the native caret and spellcheck while only hiding glyphs. */
:global(textarea:has(+ .composer-markdown)) {
  position: relative;
  z-index: 1;
  -webkit-text-fill-color: transparent;
  caret-color: currentColor;
}
:global(textarea:has(+ .composer-markdown)::selection) {
  background: color-mix(in srgb, var(--ui-primary) 38%, transparent);
}
.heavy {
  -webkit-text-stroke: 0.035em currentColor;
}
.mark,
.muted {
  color: var(--ui-text-muted);
}
.strike {
  text-decoration: line-through;
}
.code {
  background: color-mix(in srgb, var(--ui-primary) 17%, transparent);
}
.bullet {
  position: relative;
  -webkit-text-fill-color: transparent;
}
.bullet::after {
  content: '•';
  position: absolute;
  inset: 0;
  -webkit-text-fill-color: currentColor;
}
</style>
