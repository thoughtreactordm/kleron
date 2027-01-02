<template>
  <UChatMessage
    :id="msg.id"
    role="user"
    :parts="[]"
    side="right"
    variant="soft"
    :compact="popover"
    :ui="messageUi"
    :class="['chat-msg-root', entranceClass]"
  >
    <template #content>
      <div
        v-if="pinParts.length"
        class="flex flex-col items-end gap-1.5"
        :class="{ 'mb-2': imageParts.length || userTextToRender }"
      >
        <template
          v-for="(card, i) in pinParts"
          :key="i"
        >
          <UserContextCardPart
            v-if="card.type === 'context-card'"
            :part="card"
          />
          <div
            v-else
            class="fx-card w-full max-w-[320px] rounded-lg border border-default/80 bg-elevated/50 px-3 py-2 text-left shadow-sm"
          >
            <div class="mb-1 flex items-center gap-1.5 min-w-0">
              <UIcon
                name="i-tabler-layout-kanban"
                class="size-3.5 shrink-0 text-muted"
              />
              <span
                v-if="card.workstreamId"
                class="text-xs font-medium shrink-0 tabular-nums text-toned bg-elevated rounded-sm px-1.5 py-0.5 leading-none"
              >
                {{ card.workstreamId }}
              </span>
              <UBadge
                v-if="card.status"
                :label="card.status"
                size="sm"
                color="neutral"
                variant="subtle"
                class="shrink-0"
              />
              <UBadge
                v-if="card.priority && card.priority !== 'none'"
                :label="card.priority"
                size="sm"
                color="neutral"
                variant="soft"
                class="shrink-0 capitalize"
              />
            </div>
            <div class="type-item-title text-default leading-snug break-words">
              {{ card.title }}
            </div>
            <p
              v-if="card.bodyExcerpt"
              class="type-supporting text-muted mt-1 leading-normal line-clamp-2"
            >
              {{ card.bodyExcerpt }}
            </p>
            <div
              v-if="card.labels.length"
              class="mt-1.5 flex flex-wrap gap-1"
            >
              <UBadge
                v-for="label in card.labels.slice(0, 4)"
                :key="label"
                :label="label"
                size="sm"
                color="neutral"
                variant="soft"
              />
              <UBadge
                v-if="card.labels.length > 4"
                :label="`+${card.labels.length - 4}`"
                size="sm"
                color="neutral"
                variant="soft"
              />
            </div>
          </div>
        </template>
      </div>

      <!-- Pasted/dragged images attached to this turn. -->
      <div
        v-if="imageParts.length"
        class="flex flex-wrap justify-end gap-2"
        :class="{ 'mb-2': userTextToRender }"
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

      <div
        v-if="context"
        class="mb-1 flex items-center gap-1 text-xs text-muted"
      >
        <UIcon
          name="i-tabler-corner-down-right"
          class="size-3 shrink-0"
        />
        <span>{{ context }}</span>
      </div>

      <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events, kleron-a11y/no-static-element-interactions -- delegated clicks on links in rendered markdown; a focused link's Enter fires the same click -->
      <div
        v-if="userTextToRender"
        class="chat-markdown min-w-0 max-w-full leading-relaxed"
        :class="popover ? 'text-sm' : 'text-base'"
        @click="onMarkdownClick"
        v-html="userHtml"
      />

      <!-- A squad job's chat: the Familiar read this. -->
      <p
        v-if="steeredBy"
        class="type-supporting mt-1.5 flex items-center justify-end gap-1.5 text-muted"
      >
        <UIcon
          name="i-tabler-corner-down-right"
          class="size-3.5"
        />
        {{ steeredBy }} read this at its next step.
      </p>

      <!-- The user stopped the turn before the agent replied. -->
      <div
        v-if="cancelled"
        class="flex justify-end"
        :class="{ 'mt-2': userTextToRender || imageParts.length || pinParts.length }"
      >
        <UBadge
          :label="STOP_MARKER_LABEL.cancelled"
          icon="i-tabler-ban"
          color="error"
          variant="subtle"
          size="md"
        />
      </div>

      <!-- The newest try gave no answer, and an earlier one did. -->
      <div
        v-if="answers"
        class="mt-1 flex justify-end"
      >
        <AnswerArrows
          :answers="answers"
          :settled="answersSettled"
        />
      </div>
    </template>

    <template
      v-if="canRewind"
      #actions
    >
      <IconButton
        label="Rewind to here"
        icon="i-tabler-arrow-back-up"
        size="xs"
        variant="ghost"
        color="neutral"
        @click="conversationId && rewindTo(conversationId, msg.id)"
      />
    </template>
  </UChatMessage>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { AUTO_CONTINUE_LIMIT } from '@shared/autoContinue'
import { STOP_MARKER_LABEL } from '@shared/chatStopMarker'
import { renderMarkdown } from '@renderer/utils/markdown'
import { useMountEntrance } from '@renderer/composables/useMountEntrance'
import { useChatConversation } from '@renderer/composables/useChatConversation'
import { useChatEmbed } from '@renderer/composables/useChatEmbed'
import { useChatRewind } from '@renderer/composables/useChatRewind'
import IconButton from '@renderer/components/shared/IconButton.vue'
import type { AnswerVersions } from '@shared/chatDb'
import AnswerArrows from './AnswerArrows.vue'
import UserContextCardPart from './UserContextCardPart.vue'

import type { ChatMessage, ChatMessagePart } from '../../types'

const props = defineProps<{
  msg: ChatMessage
  /** The user stopped the turn before the agent produced anything. */
  cancelled?: boolean
  /** In a squad job's chat, the Familiar this message steered. */
  steeredBy?: string
  /** In a Familiar's thread, a quiet context line (e.g. `Sent to WS43-12`). */
  userContext?: string
  answers?: AnswerVersions
  answersSettled?: boolean
  /** Delegated click handler for `.chat-markdown` wrappers (file refs etc.). */
  onMarkdownClick: (event: MouseEvent) => void
}>()

const entranceClass = useMountEntrance()
const { popover = false } = useChatEmbed()
const { conversationId } = useChatConversation()
const { offered, rewindTo } = useChatRewind()
const canRewind = offered(conversationId)

const context = computed(() => {
  const auto = props.msg.parts?.find((p) => p.type === 'auto-continue')
  if (auto?.type !== 'auto-continue') return props.userContext
  return `Sent by Kleron, ${auto.attempt} of ${AUTO_CONTINUE_LIMIT} in a row`
})

/** Inline image parts attached to this user message (pasted/dragged). */
const imageParts = computed(
  () =>
    props.msg.parts?.filter(
      (p): p is Extract<ChatMessagePart, { type: 'image' }> => p.type === 'image'
    ) ?? []
)

/** Pin previews (kanban + every other card type) snapshotted at send, in pin order. */
const pinParts = computed(
  () =>
    props.msg.parts?.filter(
      (p): p is Extract<ChatMessagePart, { type: 'kanban-card' | 'context-card' }> =>
        p.type === 'kanban-card' || p.type === 'context-card'
    ) ?? []
)

/**
 * Rendered HTML for user messages. Prefers `displayContent` (set for a `/command` with a
 * `display-text` frontmatter override), otherwise renders raw `content` through markdown like
 * agent replies.
 */
const userTextToRender = computed(() => {
  const display = props.msg.displayContent ?? props.msg.content
  return display.trim()
})

const userHtml = computed(() => renderMarkdown(userTextToRender.value))

// Narrow SideChat threads reclaim the desktop right-bubble gutter for multi-line/markdown/code
// prompts and enforce `min-w-0 max-w-full` across the flex chain so `<pre>` scrolls instead of
// clipping past the panel edge.
const hasRichBlock = computed(
  () =>
    /\n|```|^#{1,6}\s|^[-*+]\s|^\d+\.\s/m.test(userTextToRender.value) || pinParts.value.length > 0
)
const messageUi = computed(() => {
  if (!popover) return undefined
  return {
    root: 'min-w-0 max-w-full',
    container: hasRichBlock.value
      ? 'min-w-0 max-w-full w-full ms-0'
      : 'min-w-0 max-w-[calc(100%-1.5rem)] ms-auto',
    body: 'min-w-0 max-w-full w-full',
    content: 'min-w-0 max-w-full overflow-hidden px-3 py-2'
  }
})
</script>
