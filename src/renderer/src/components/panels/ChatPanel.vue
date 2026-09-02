<template>
  <DockviewProviders>
    <div
      class="panel-body"
      data-tour-id="chat"
    >
      <Chat
        :conversation-id="conversationId"
        :show-sidebar="isChatZone"
      />
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue'
import DockviewProviders from './DockviewProviders.vue'
import Chat from './chat/Chat.vue'
import { useChatStore } from '@renderer/stores/chat'
import { useLayoutStore, workspaceMode } from '@renderer/stores/layout'
import { parsePanelId } from '@shared/panelId'

const props = defineProps<{
  params?: {
    api?: { id: string; title: string; setTitle?: (title: string) => void }
    params?: { conversationId?: string }
    containerApi?: unknown
  }
}>()

const chatStore = useChatStore()
const layout = useLayoutStore()

const panelId = computed(() => props.params?.api?.id ?? '')
const conversationId = computed(() => {
  const fromParams = props.params?.params?.conversationId
  if (fromParams) return fromParams
  return parsePanelId(panelId.value).conversationId ?? null
})

const isChatZone = computed(
  () =>
    !!conversationId.value &&
    layout.chatZoneConvId === conversationId.value &&
    workspaceMode.value === 'chat'
)

const convTitle = computed(() => {
  const id = conversationId.value
  if (!id) return null
  return chatStore.conversations.find((c) => c.id === id)?.title ?? 'Chat'
})

watch(
  convTitle,
  (title) => {
    if (title) props.params?.api?.setTitle?.(title)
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
