<template>
  <div class="flex h-full flex-col overflow-hidden">
    <header class="flex shrink-0 items-center gap-1 border-b border-default px-2 py-2">
      <UButton
        icon="i-lucide-chevron-left"
        color="neutral"
        variant="ghost"
        size="sm"
        aria-label="Back to chats"
        @click="$emit('back')"
      />
      <div class="min-w-0 flex-1">
        <p class="truncate text-sm font-medium">{{ title }}</p>
        <p
          v-if="streaming"
          class="truncate text-xs text-muted"
        >
          Working…
        </p>
      </div>
      <UButton
        v-if="streaming"
        icon="i-lucide-square"
        color="neutral"
        variant="ghost"
        size="sm"
        aria-label="Stop this turn"
        @click="stop"
      />
    </header>

    <div
      ref="scroller"
      class="flex-1 overflow-y-auto overscroll-contain px-3 py-2"
    >
      <div
        v-if="hydrating"
        class="flex justify-center py-10"
      >
        <UIcon
          name="i-lucide-loader-circle"
          class="size-5 animate-spin text-muted"
        />
      </div>
      <ChatMessageList
        v-else
        :messages="messages"
      />
    </div>

    <ChatPermissionPrompt
      v-if="permissions.length > 0"
      :requests="permissions"
      :conversation-id="conversationId"
      class="shrink-0 border-t border-default"
      @resume="sendText"
    />

    <form
      class="flex shrink-0 items-end gap-2 border-t border-default p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
      @submit.prevent="send"
    >
      <UTextarea
        v-model="draft"
        class="flex-1"
        :rows="1"
        autoresize
        :maxrows="6"
        placeholder="Message"
        :disabled="sending"
        @keydown.enter.exact.prevent="send"
      />
      <UButton
        type="submit"
        icon="i-lucide-arrow-up"
        :loading="sending"
        :disabled="!draft.trim()"
        aria-label="Send"
      />
    </form>
  </div>
</template>

<script setup lang="ts">
/**
 * One conversation, on a phone (spec-kleron-remote §3.5, R0-6).
 *
 * The transcript is `ChatMessageList` — the renderer's own component, the same
 * one the desktop panel mounts, over the same store. Nothing about the message
 * tree is reimplemented here; what this file replaces is only `Chat.vue`'s
 * *panel* concerns (Dockview, the rolodex, the context tray, Fresh Mode, the
 * agent selector), which are desk furniture.
 *
 * Sending goes through `useChatSend`, for the same reason: it already records
 * the git baseline, persists the user bubble and kicks the agent off, and a
 * second copy of that sequence would be a second thing to keep in step.
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import ChatMessageList from '@renderer/components/chat/ChatMessageList.vue'
import ChatPermissionPrompt from '@renderer/components/chat/ChatPermissionPrompt.vue'
import { provideChatConversation } from '@renderer/composables/useChatConversation'
import { useChatSend } from '@renderer/composables/useChatSend'
import { useChatStore } from '@renderer/stores/chat'
import { notifyError } from '@renderer/utils/notifyError'
import type { QueuedChatMessage } from '@renderer/stores/chat'

const props = defineProps<{ conversationId: string; title: string }>()
defineEmits<{ back: [] }>()

const chatStore = useChatStore()
const { sendMessage } = useChatSend()

const conversationId = computed(() => props.conversationId)
provideChatConversation(conversationId)

const draft = ref('')
const sending = ref(false)
const scroller = ref<HTMLElement | null>(null)

const messages = computed(() => chatStore.getMessagesFor(props.conversationId))
const hydrating = computed(
  () => chatStore.isHydratingFor(props.conversationId) && messages.value.length === 0
)
const streaming = computed(() => chatStore.isStreamingFor(props.conversationId))

/**
 * The open permission requests for this thread.
 *
 * `ChatPermissionPrompt` is the desktop's own card and answers them itself
 * through the store, so there is no decision logic here — which also means the
 * phone cannot answer one a different way than the desk does.
 */
const permissions = computed(() => chatStore.getPermissionsFor(props.conversationId))

function scrollToEnd(): void {
  nextTick(() => {
    const el = scroller.value
    if (el) el.scrollTop = el.scrollHeight
  })
}

async function sendText(text: string): Promise<void> {
  if (!text || sending.value) return
  sending.value = true
  const queued: QueuedChatMessage = {
    id: crypto.randomUUID(),
    agentPrompt: text,
    text,
    displayContent: text,
    queuedAt: new Date().toISOString()
  }
  try {
    await sendMessage(props.conversationId, queued)
    scrollToEnd()
  } catch (err) {
    // Put the text back rather than losing it: the phone is the device where
    // retyping is most expensive.
    draft.value = text
    notifyError({ title: "Couldn't send your message", error: err })
  } finally {
    sending.value = false
  }
}

async function send(): Promise<void> {
  const text = draft.value.trim()
  if (!text) return
  draft.value = ''
  await sendText(text)
}

async function stop(): Promise<void> {
  try {
    await chatStore.stopCurrentTurn(props.conversationId)
  } catch (err) {
    notifyError({ title: "Couldn't stop the turn", error: err })
  }
}

onMounted(async () => {
  await chatStore.hydrateConversation(props.conversationId)
  scrollToEnd()
})

// Follow the thread while it streams. No "scrolled up, so don't jump" rule
// yet: that is a real behaviour the desktop has and this does not, and it
// belongs with the rest of the scroll work rather than half-done here.
watch(
  () => messages.value.length,
  () => scrollToEnd()
)
</script>
