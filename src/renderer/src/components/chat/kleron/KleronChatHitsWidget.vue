<template>
  <div class="flex flex-col gap-0.5">
    <UButton
      v-for="hit in visible"
      :key="hit.messageId"
      variant="ghost"
      color="neutral"
      size="xs"
      block
      :disabled="hit.deleted"
      :ui="{ base: 'items-start justify-start gap-1.5 px-1' }"
      @click="openHit(hit.conversationId, hit.messageId)"
    >
      <UIcon
        :name="hit.icon"
        class="mt-0.5 size-3.5 shrink-0 text-muted"
      />
      <span class="flex min-w-0 flex-1 flex-col text-left">
        <span class="flex items-baseline gap-2">
          <span
            class="type-item-title min-w-0 flex-1 truncate"
            :class="hit.deleted ? 'text-dimmed line-through' : 'text-default'"
          >
            {{ hit.title }}
          </span>
          <span
            v-if="hit.when"
            class="type-micro shrink-0 text-dimmed"
          >
            {{ hit.when }}
          </span>
        </span>
        <span
          v-if="hit.snippet.length"
          class="type-supporting line-clamp-2 font-normal text-dimmed"
        >
          <template
            v-for="(seg, i) in hit.snippet"
            :key="i"
          >
            <mark
              v-if="seg.match"
              class="rounded-xs bg-primary/15 text-highlighted"
              >{{ seg.text }}</mark
            >
            <template v-else>{{ seg.text }}</template>
          </template>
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
 * `chat_search` result: the matching messages under their chat's live title,
 * with the match highlighted. A row opens that chat scrolled to the message.
 */
import { computed, ref } from 'vue'
import { snippetSegments, type WidgetSpec } from '@renderer/utils/kleronToolWidget'
import { useChatStore } from '@renderer/stores/chat'
import { useLayoutStore } from '@renderer/stores/layout'
import { notifyError } from '@renderer/utils/notifyError'
import { timeAgo } from '@renderer/utils/timeAgo'
import KleronListFooter from './KleronListFooter.vue'

const props = defineProps<{
  spec: Extract<WidgetSpec, { kind: 'chat-hits' }>
}>()

const PREVIEW_ROWS = 5

const ROLE_ICONS: Record<string, string> = {
  user: 'i-tabler-user',
  agent: 'i-tabler-robot',
  system: 'i-tabler-info-circle'
}

const chatStore = useChatStore()
const layoutStore = useLayoutStore()

const expanded = ref(false)

const hits = computed(() => {
  const loaded = chatStore.conversations.length > 0
  return props.spec.hits.map((hit) => {
    const conv = chatStore.conversations.find((c) => c.id === hit.conversationId)
    return {
      conversationId: hit.conversationId,
      messageId: hit.messageId,
      title: conv?.title || hit.title || 'Untitled chat',
      icon: ROLE_ICONS[hit.role ?? ''] ?? 'i-tabler-message',
      when: hit.timestamp ? timeAgo(hit.timestamp) : '',
      snippet: snippetSegments(hit.snippet ?? ''),
      // Gone from a loaded chat list; unknown while it loads.
      deleted: loaded && !conv
    }
  })
})

const visible = computed(() => (expanded.value ? hits.value : hits.value.slice(0, PREVIEW_ROWS)))

const hiddenCount = computed(() => hits.value.length - visible.value.length)

async function openHit(conversationId: string, messageId: string): Promise<void> {
  // The panel showing the chat takes the request once it's mounted.
  chatStore.requestRevealMessage(conversationId, messageId)
  try {
    await layoutStore.openConversationPanel(conversationId)
  } catch (error) {
    notifyError({
      title: "Couldn't open that chat",
      error,
      description: 'Open it from the chat sidebar instead.'
    })
  }
}
</script>
