<template>
  <!-- A context compaction (spec-chat-compaction CC3, §6.2): a hairline that
       says how much the context shrank; a summary, when there is one, folds
       out beneath it. Save to Wiki distills the chat up to here (CC8). -->
  <div class="chat-msg-root px-4 py-2">
    <USeparator :ui="{ border: 'border-default', container: 'mx-2 gap-0.5' }">
      <UButton
        v-if="part.summary"
        icon="i-lucide-fold-vertical"
        color="neutral"
        variant="ghost"
        size="xs"
        :trailing-icon="open ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
        :aria-expanded="open"
        class="font-mono text-xs text-muted"
        @click="open = !open"
      >
        {{ label }}
      </UButton>
      <span
        v-else
        class="flex items-center gap-1.5 font-mono text-xs text-muted"
      >
        <UIcon
          name="i-lucide-fold-vertical"
          class="size-3.5 text-dimmed"
        />
        {{ label }}
      </span>
      <IconButton
        v-if="canDistill"
        label="Save to Wiki"
        icon="i-lucide-book-up"
        color="neutral"
        variant="ghost"
        size="xs"
        class="text-dimmed"
        @click="saveToWiki"
      />
    </USeparator>
    <UCollapsible
      v-if="part.summary"
      v-model:open="open"
    >
      <template #content>
        <p class="type-supporting mx-auto mt-2 max-w-prose whitespace-pre-wrap text-muted">
          {{ part.summary }}
        </p>
      </template>
    </UCollapsible>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { CompactionDividerPart } from '@shared/chat'
import IconButton from '@renderer/components/shared/IconButton.vue'
import { compactionLabel } from '@renderer/utils/compaction'
import { notifyError } from '@renderer/utils/notifyError'
import { useChatConversation } from '@renderer/composables/useChatConversation'
import { useChatDistill } from '@renderer/composables/useChatDistill'

const props = defineProps<{ part: CompactionDividerPart; messageId: string }>()

const open = ref(false)
const label = computed(() => compactionLabel(props.part))

const { conversationId } = useChatConversation()
const { wikiAvailable, distillToWiki } = useChatDistill()
const canDistill = computed(() => !!conversationId.value && wikiAvailable())

function saveToWiki(): void {
  const id = conversationId.value
  if (!id) return
  distillToWiki({
    conversationId: id,
    dividerMessageId: props.messageId,
    ...(props.part.checkpointId && { checkpointId: props.part.checkpointId })
  }).catch((err) => notifyError({ title: "Couldn't distill to Wiki", error: err }))
}
</script>
