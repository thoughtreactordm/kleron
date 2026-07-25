<template>
  <UChatMessage
    :id="msg.id"
    role="user"
    :parts="[]"
    side="right"
    :variant="msg.gagGif ? 'naked' : 'soft'"
    :class="entranceClass"
  >
    <template #content>
      <!-- Pasted/dragged images attached to this turn (WS10-3). -->
      <div
        v-if="imageParts.length"
        class="flex flex-wrap justify-end gap-2"
        :class="{ 'mb-2': userTextToRender || msg.gagGif }"
      >
        <img
          v-for="(img, i) in imageParts"
          :key="i"
          :src="img.dataUri"
          :alt="img.filename || 'attached image'"
          class="max-h-[280px] max-w-[280px] rounded-[var(--ui-radius)] bg-muted object-contain"
          loading="lazy"
        />
      </div>

      <img
        v-if="msg.gagGif"
        :src="msg.gagGif.previewUrl"
        :alt="msg.gagGif.title"
        class="max-w-[400px] rounded-[var(--ui-radius)] bg-muted object-cover"
        :style="gagGifStyle"
        loading="eager"
      />

      <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events vuejs-accessibility/no-static-element-interactions -->
      <div
        v-else-if="userTextToRender"
        class="chat-markdown text-base leading-relaxed"
        @click="onMarkdownClick"
        v-html="userHtml"
      />
    </template>
  </UChatMessage>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { renderMarkdown } from '@renderer/utils/markdown'
import { useMountEntrance } from '@renderer/composables/useMountEntrance'

import type { ChatMessage, ChatMessagePart } from '../../types'

const props = defineProps<{
  msg: ChatMessage
  /** Delegated click handler for `.chat-markdown` wrappers (file refs etc.). */
  onMarkdownClick: (event: MouseEvent) => void
}>()

const entranceClass = useMountEntrance()

/** Inline image parts attached to this user message (pasted/dragged, WS10-3). */
const imageParts = computed(
  () =>
    props.msg.parts?.filter(
      (p): p is Extract<ChatMessagePart, { type: 'image' }> => p.type === 'image'
    ) ?? []
)

/**
 * Rendered HTML for user messages. Prefers `displayContent` (set when the
 * submission was a `/command` with a `display-text` frontmatter override),
 * otherwise renders the raw `content` through markdown so inline code, bold,
 * lists etc. show up in the transcript just like agent replies.
 */
const userTextToRender = computed(() => {
  const display = props.msg.displayContent ?? props.msg.content
  return display.trim()
})

const userHtml = computed(() => renderMarkdown(userTextToRender.value))

const gagGifStyle = computed(() => {
  const gif = props.msg.gagGif
  if (!gif?.width || !gif.height) return { minWidth: '200px', minHeight: '150px' }
  const width = Math.min(gif.width, 400)
  return {
    width: `${width}px`,
    aspectRatio: `${gif.width} / ${gif.height}`
  }
})
</script>
