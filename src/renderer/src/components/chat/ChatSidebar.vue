<template>
  <div class="flex h-full">
    <div class="flex h-full min-w-0 flex-1 flex-col bg-elevated/50">
      <!-- Header -->
      <div class="flex items-center justify-between px-3 py-2 border-b border-default">
        <span class="text-xs font-semibold text-muted uppercase tracking-wider">Chats</span>
        <div class="flex items-center gap-0.5">
          <UButton
            icon="i-lucide-plus"
            variant="ghost"
            color="neutral"
            size="xs"
            aria-label="New chat"
            :disabled="chatStore.isStreaming"
            @click="$emit('new-chat')"
          />
          <UButton
            icon="i-lucide-panel-left-close"
            variant="ghost"
            color="neutral"
            size="xs"
            aria-label="Close sidebar"
            @click="chatStore.toggleSidebar()"
          />
        </div>
      </div>

      <!-- Content -->
      <div class="flex-1 min-h-0 overflow-y-auto">
        <!-- Loading state -->
        <div
          v-if="chatStore.conversationsLoading"
          class="flex flex-col items-center justify-center py-12 text-muted"
        >
          <UIcon
            name="i-lucide-loader-2"
            class="size-5 animate-spin mb-2"
          />
          <span class="text-xs">Loading conversations…</span>
        </div>

        <!-- Empty state -->
        <div
          v-else-if="chatStore.sortedConversations.length === 0"
          class="flex flex-col items-center justify-center py-12 px-4 text-center"
        >
          <UIcon
            name="i-lucide-message-square-plus"
            class="size-8 text-muted mb-2"
          />
          <p class="text-xs text-muted">No conversations yet</p>
          <p class="text-xs text-muted/60 mt-1">Start chatting to create one.</p>
        </div>

        <!-- Conversation list -->
        <div
          v-else
          class="py-1"
        >
          <button
            v-for="conv in chatStore.sortedConversations"
            :key="conv.id"
            class="group flex w-full items-start gap-2 px-3 py-2.5 text-left transition-colors"
            :class="
              conv.id === chatStore.currentConversationId
                ? 'bg-elevated border-l-2 border-primary'
                : 'hover:bg-elevated'
            "
            @click="$emit('select', conv.id)"
          >
            <!-- Agent icon -->
            <UIcon
              :name="conv.agentIcon || 'i-lucide-bot'"
              class="size-4 shrink-0 mt-0.5 text-muted"
            />

            <!-- Content -->
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5 min-w-0">
                <span class="text-sm font-medium text-default truncate min-w-0">{{
                  conv.title
                }}</span>
                <UIcon
                  v-if="conv.pinned"
                  name="i-lucide-pin"
                  class="size-3 shrink-0 text-primary"
                />
              </div>
              <p class="text-xs text-muted/60 truncate mt-0.5">
                {{ conv.lastMessagePreview || 'No messages' }}
              </p>
              <span class="text-xs text-muted/40 mt-0.5 block">{{
                relativeTime(conv.updatedAt)
              }}</span>
            </div>

            <!-- Pin toggle (visible on hover) -->
            <UButton
              :icon="conv.pinned ? 'i-lucide-pin-off' : 'i-lucide-pin'"
              variant="ghost"
              color="neutral"
              size="xs"
              class="shrink-0 opacity-0 group-hover:opacity-100 transition-opacity"
              :aria-label="conv.pinned ? 'Unpin conversation' : 'Pin conversation'"
              @click.stop="chatStore.togglePin(conv.id)"
            />
          </button>
        </div>
      </div>
    </div>

    <!-- Resize handle -->
    <div
      class="w-1 cursor-col-resize hover:bg-primary/30 active:bg-primary/50 transition-colors border-r border-default"
      @mousedown="onResizeStart"
    />
  </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'
import { useChatStore } from '@renderer/stores/chat'

const emit = defineEmits<{
  select: [conversationId: string]
  'new-chat': []
  resize: [width: number]
}>()

const chatStore = useChatStore()

onMounted(() => {
  chatStore.loadConversations()
})

let resizing = false
let startX = 0
let startWidth = 0

function onResizeStart(e: MouseEvent): void {
  resizing = true
  startX = e.clientX
  const root = (e.target as HTMLElement).parentElement
  startWidth = root?.offsetWidth ?? 256
  document.addEventListener('mousemove', onResizeMove)
  document.addEventListener('mouseup', onResizeEnd)
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
}

function onResizeMove(e: MouseEvent): void {
  if (!resizing) return
  const delta = e.clientX - startX
  const newWidth = Math.min(360, Math.max(180, startWidth + delta))
  emit('resize', newWidth)
}

function onResizeEnd(): void {
  resizing = false
  document.removeEventListener('mousemove', onResizeMove)
  document.removeEventListener('mouseup', onResizeEnd)
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
}

onUnmounted(() => {
  if (resizing) onResizeEnd()
})

function relativeTime(epochMs: number): string {
  const s = Math.round((Date.now() - epochMs) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  const d = Math.floor(s / 86400)
  if (d < 7) return `${d}d ago`
  return new Date(epochMs).toLocaleDateString()
}
</script>
