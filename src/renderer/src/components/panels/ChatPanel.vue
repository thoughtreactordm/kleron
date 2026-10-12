<template>
  <DockviewProviders>
    <div
      class="panel-body"
      :class="showActiveFocus ? 'ring-2 ring-inset ring-primary/50' : ''"
      data-tour-id="chat"
      data-layout-role="chat"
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
import { useLayoutStore, workspaceMode, dockviewApi } from '@renderer/stores/layout'
import { parsePanelId } from '@shared/panelId'
import { traceChatZone } from '@renderer/diagnostics/chatZoneTrace'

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

// In Editor Mode several conversation panels coexist, so the visibly active one
// gets an explicit focus ring. Chat Mode has a single always-active chat zone,
// where a persistent ring would be noise — hence the mode gate. The ring is
// driven by the reactive active-panel id, so a mode switch can't leave it stale.
const showActiveFocus = computed(
  () => workspaceMode.value === 'editor' && layout.activePanelId === panelId.value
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

// The history sidebar rides on the chat-zone role. Trace every hand-over from
// the panel's own point of view, so the diagnostics log names the panel (and
// the group it sits in) that gained or lost the sidebar — the symptom the
// `chat-zone` sync entries explain.
watch(
  isChatZone,
  (now, before) => {
    if (now === before || (!now && before === undefined)) return
    traceChatZone({
      event: now ? 'history:gained' : 'history:lost',
      api: dockviewApi.value,
      zoneConv: layout.chatZoneConvId,
      data: {
        panel: panelId.value,
        conv: conversationId.value,
        group: dockviewApi.value?.getPanel(panelId.value)?.group.api.id ?? null
      }
    })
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
