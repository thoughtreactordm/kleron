<template>
  <!-- The job brief (U16): the prompt the attempt started on, folded away. -->
  <div
    :data-message-id="msg.id"
    class="chat-msg-root py-1"
  >
    <UCollapsible v-model:open="open">
      <UButton
        icon="i-lucide-file-text"
        color="neutral"
        variant="ghost"
        size="xs"
        :trailing-icon="open ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
        class="text-muted"
      >
        <span>{{ label }}</span>
        <UBadge
          v-if="modelLine"
          :label="modelLine"
          :icon="isSmartRouted ? 'i-lucide-sparkles' : 'i-lucide-cpu'"
          color="neutral"
          variant="subtle"
          size="xs"
          class="ml-1 font-mono"
        />
      </UButton>
      <template #content>
        <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events, kleron-a11y/no-static-element-interactions -- delegated clicks on links in rendered markdown; a focused link's Enter fires the same click -->
        <div
          class="chat-markdown type-supporting mt-1 rounded-md bg-elevated p-2.5 text-muted"
          @click="onMarkdownClick"
          v-html="html"
        />
      </template>
    </UCollapsible>
  </div>
</template>

<script setup lang="ts">
/**
 * A squad job's brief (WS37-13, U16; mock `scripts/mocks/squad2` tab C): the
 * playbook, the card or message, and where a resumed attempt picks back up.
 * Collapsed by default, with a label naming what it carries.
 */
import { computed, ref } from 'vue'
import { formatJobModelLine } from '@shared/familiar/squad'
import { useSquadJobChat } from '@renderer/composables/useSquadJobChat'
import { renderMarkdown } from '@renderer/utils/markdown'
import type { ChatMessage } from '@renderer/types'

const props = defineProps<{
  msg: ChatMessage
  onMarkdownClick: (event: MouseEvent) => void
}>()

const open = ref(false)
const jobChat = useSquadJobChat()
const modelLine = computed(() => formatJobModelLine(jobChat.value?.job.value))
const isSmartRouted = computed(() =>
  Boolean(jobChat.value?.job.value?.routeReason?.startsWith('Smart Routing'))
)

/** The brief's sections (`jobBrief.ts`), by heading, as the label names them. */
const SECTIONS: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^## Playbook$/m, () => 'playbook'],
  [/^## The card( [^:\n]+)?:/m, (m) => `card${m[1] ?? ''}`],
  [/^## The message$/m, () => 'message'],
  [/^## Scheduled: (.+?) \(/m, (m) => m[1]],
  [/^## Where this card came from$/m, () => 'hand-off'],
  [/^## Memory$/m, () => 'memory'],
  [/^## Picking back up$/m, () => 'where it got to'],
  [/^## Checks failed$/m, () => 'checks failed'],
  [/^It got stuck, and the user's hint/m, () => 'your hint']
]

const label = computed(() => {
  const text = props.msg.content
  const parts = SECTIONS.flatMap(([re, name]) => {
    const m = re.exec(text)
    return m ? [name(m)] : []
  })
  return parts.length ? `Job brief: ${parts.join(', ')}` : 'Job brief'
})

const html = computed(() => (open.value ? renderMarkdown(props.msg.content) : ''))
</script>
