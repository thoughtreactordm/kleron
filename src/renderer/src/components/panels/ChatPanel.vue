<template>
  <DockviewProviders>
    <div
      class="panel-body"
      data-tour-id="chat"
    >
      <Chat
        :bound-conversation-id="boundConversationId"
        :is-spawned="isSpawned"
        :instance-id="panelId"
        @conversation-bound="onConversationBound"
      />
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { computed, ref, watch, onMounted, onBeforeUnmount } from 'vue'
import DockviewProviders from './DockviewProviders.vue'
import Chat from './chat/Chat.vue'
import { useChatStore } from '@renderer/stores/chat'

const props = defineProps<{
  params?: {
    api?: { id: string; title: string; setTitle?: (title: string) => void }
    params?: { instanceId?: string; conversationId?: string }
    containerApi?: unknown
  }
}>()

const chatStore = useChatStore()

const panelId = computed(() => props.params?.params?.instanceId ?? props.params?.api?.id ?? '')
const isSpawned = computed(() => !!props.params?.params?.instanceId)
const boundConversationId = computed(() => props.params?.params?.conversationId ?? null)

const activeConvId = ref<string | null>(boundConversationId.value)

function onConversationBound(conversationId: string): void {
  activeConvId.value = conversationId
  if (isSpawned.value && panelId.value) {
    chatStore.registerSpawnedPanel(panelId.value, conversationId)
  }
}

onMounted(() => {
  if (isSpawned.value && boundConversationId.value && panelId.value) {
    chatStore.registerSpawnedPanel(panelId.value, boundConversationId.value)
  }
})

onBeforeUnmount(() => {
  if (isSpawned.value && panelId.value) {
    chatStore.unregisterSpawnedPanel(panelId.value)
  }
})

const convTitle = computed(() => {
  const id = activeConvId.value ?? boundConversationId.value
  if (!id) return null
  return chatStore.conversations.find((c) => c.id === id)?.title ?? 'Chat'
})

watch(
  convTitle,
  (title) => {
    if (title && isSpawned.value) {
      props.params?.api?.setTitle?.(title)
    }
  },
  { immediate: true }
)
</script>

<style scoped>
.panel-body {
  width: 100%;
  height: 100%;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
</style>
