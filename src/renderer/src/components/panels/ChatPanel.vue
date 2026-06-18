<template>
  <DockviewProviders>
    <div class="panel-body">
      <Chat
        :bound-conversation-id="boundConversationId"
        :is-spawned="isSpawned"
      />
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue'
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

const isSpawned = computed(() => !!props.params?.params?.instanceId)
const boundConversationId = computed(() => props.params?.params?.conversationId ?? null)

const convTitle = computed(() => {
  if (!boundConversationId.value) return null
  return chatStore.conversations.find((c) => c.id === boundConversationId.value)?.title ?? 'Chat'
})

watch(
  convTitle,
  (title) => {
    if (title && boundConversationId.value) {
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
