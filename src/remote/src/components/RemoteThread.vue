<template>
  <div class="flex h-full flex-col overflow-hidden">
    <header class="flex shrink-0 items-center gap-1 border-b border-default px-2 py-2">
      <UButton
        icon="i-tabler-chevron-left"
        color="neutral"
        variant="ghost"
        size="sm"
        aria-label="Back to chats"
        @click="$emit('back')"
      />
      <div class="min-w-0 flex-1">
        <p class="truncate text-sm font-medium">{{ activeTitle }}</p>
        <p
          v-if="streaming"
          class="truncate text-xs text-muted"
        >
          Working…
        </p>
      </div>
      <UButton
        v-if="streaming && canAct"
        icon="i-tabler-square"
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
      @scroll="onScroll"
    >
      <div
        v-if="hydrating"
        class="flex justify-center py-10"
      >
        <UIcon
          name="i-tabler-loader-2"
          class="size-5 animate-spin text-muted"
        />
      </div>
      <p
        v-else-if="!activeId && messages.length === 0"
        class="px-4 py-12 text-center text-sm text-muted"
      >
        Send a message to start a new chat in an isolated worktree.
      </p>
      <ChatMessageList
        v-else
        :messages="messages"
      />
    </div>

    <ChatPermissionPrompt
      v-if="activeId && permissions.length > 0 && canAct"
      :requests="permissions"
      :conversation-id="activeId"
      :allow-always-option="false"
      class="shrink-0 border-t border-default"
      @resume="sendText"
    />

    <RemoteComposerPicker
      v-if="!activeId && canAct"
      v-model:agent-id="selectedAgentId"
      v-model:effort="selectedEffort"
    />

    <form
      v-if="canAct"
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
        @keydown.enter.exact="onEnter"
      />
      <UButton
        type="submit"
        icon="i-tabler-arrow-up"
        :loading="sending"
        :disabled="sending || !draft.trim()"
        aria-label="Send"
      />
    </form>
    <p
      v-else
      class="shrink-0 border-t border-default px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-center text-xs text-muted"
    >
      Read-only device — pair with Control to send messages or answer prompts.
    </p>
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
import { provideChatEmbed } from '@renderer/composables/useChatEmbed'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useChatSend } from '@renderer/composables/useChatSend'
import { useChatStore } from '@renderer/stores/chat'
import { notifyError } from '@renderer/utils/notifyError'
import type { QueuedChatMessage } from '@renderer/stores/chat'
import type { EffortLevel } from '@renderer/types'
import RemoteComposerPicker from './RemoteComposerPicker.vue'

const props = withDefaults(
  defineProps<{ conversationId: string | null; title: string; canAct?: boolean }>(),
  { canAct: true }
)
const emit = defineEmits<{ back: []; created: [conv: { id: string; title: string }] }>()

const chatStore = useChatStore()
const { sendMessage } = useChatSend()
const { defaultAgent, getAgentById } = useAgentConfig()

const activeId = ref<string | null>(props.conversationId)
const activeTitle = ref(props.title)
const providedConversationId = computed(() => activeId.value ?? '')
provideChatConversation(providedConversationId)
provideChatEmbed({ embedded: false, remote: true })

const selectedAgentId = ref<string | undefined>(defaultAgent.value?.id)
const selectedEffort = ref<EffortLevel | null>(null)
watch(
  defaultAgent,
  (next) => {
    if (!selectedAgentId.value && next) selectedAgentId.value = next.id
  },
  { immediate: true }
)

const draft = ref('')
const sending = ref(false)
const scroller = ref<HTMLElement | null>(null)
const pinnedToBottom = ref(true)

const messages = computed(() => (activeId.value ? chatStore.getMessagesFor(activeId.value) : []))
const hydrating = computed(
  () => !!activeId.value && chatStore.isHydratingFor(activeId.value) && messages.value.length === 0
)
const streaming = computed(() =>
  activeId.value ? chatStore.isStreamingFor(activeId.value) : false
)

/**
 * The open permission requests for this thread.
 *
 * `ChatPermissionPrompt` is the desktop's own card and answers them itself
 * through the store, so there is no decision logic here — which also means the
 * phone cannot answer one a different way than the desk does.
 */
const permissions = computed(() =>
  activeId.value ? chatStore.getPermissionsFor(activeId.value) : []
)

function onScroll(): void {
  const el = scroller.value
  if (!el) return
  pinnedToBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 64
}

function scrollToEnd(force = false): void {
  if (!force && !pinnedToBottom.value) return
  nextTick(() => {
    const el = scroller.value
    if (el) el.scrollTop = el.scrollHeight
  })
}

function onEnter(event: KeyboardEvent): void {
  // Touch keyboards expect Return to insert a newline; desktop browsers keep Enter-to-send.
  if (globalThis.matchMedia?.('(pointer: coarse)').matches) return
  event.preventDefault()
  void send()
}

async function sendText(text: string): Promise<void> {
  if (!text || sending.value || !props.canAct) return
  sending.value = true
  const queued: QueuedChatMessage = {
    id: crypto.randomUUID(),
    agentPrompt: text,
    text,
    displayContent: text,
    queuedAt: new Date().toISOString()
  }
  try {
    let targetId = activeId.value
    if (!targetId) {
      const id = crypto.randomUUID()
      const title = text.replace(/\s+/g, ' ').trim().slice(0, 60) || 'New chat'
      await window.api.chatCreateConversation({ id, title })
      activeId.value = id
      activeTitle.value = title
      chatStore.ensureConvState(id)
      const chosen =
        (selectedAgentId.value ? getAgentById(selectedAgentId.value) : null) ?? defaultAgent.value
      if (chosen) chatStore.setComposerAgent(id, chosen, { sticky: false })
      // Bounded here as well as in the picker: the ceiling can move between the
      // pick and the send, and the desk's answer is the one that counts (R1-2).
      chatStore.setComposerEffort(id, chatStore.boundedEffort(chosen, selectedEffort.value, true), {
        sticky: false
      })
      emit('created', { id, title })
      targetId = id
    }
    pinnedToBottom.value = true
    await sendMessage(targetId, queued, { preserveLiveSession: true })
    scrollToEnd(true)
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
  if (sending.value) return
  const text = draft.value.trim()
  if (!text) return
  draft.value = ''
  await sendText(text)
}

async function stop(): Promise<void> {
  if (!activeId.value) return
  try {
    await chatStore.stopCurrentTurn(activeId.value)
  } catch (err) {
    notifyError({ title: "Couldn't stop the turn", error: err })
  }
}

onMounted(async () => {
  if (!activeId.value) return
  await chatStore.hydrateConversation(activeId.value)
  scrollToEnd(true)
})

// Follow the thread while it streams, but stay put when the user has scrolled up.
watch(
  () => messages.value.length,
  () => scrollToEnd()
)
</script>
