<template>
  <div class="flex h-full flex-col border-r border-default bg-elevated/50">
    <!-- Header -->
    <div class="flex items-center justify-between px-3 py-2 border-b border-default">
      <span class="text-xs font-semibold text-muted uppercase tracking-wider">Conversations</span>
      <UButton
        icon="i-lucide-panel-left-close"
        variant="ghost"
        color="neutral"
        size="xs"
        aria-label="Close sidebar"
        @click="chatStore.toggleSidebar()"
      />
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
        <p class="text-xs text-muted/60 mt-1">Start chatting to create your first conversation.</p>
      </div>

      <!-- Conversation list -->
      <div
        v-else
        class="py-1"
      >
        <button
          v-for="conv in chatStore.sortedConversations"
          :key="conv.id"
          class="group flex w-full items-start gap-2.5 px-3 py-2.5 text-left transition-colors hover:bg-elevated"
          @click="$emit('select', conv.id)"
        >
          <!-- Agent icon -->
          <UIcon
            :name="conv.agentIcon || 'i-lucide-bot'"
            class="size-4 shrink-0 mt-0.5 text-muted"
          />

          <!-- Content -->
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5">
              <span class="text-sm font-medium text-default truncate">{{ conv.title }}</span>
              <UIcon
                v-if="conv.pinned"
                name="i-lucide-pin"
                class="size-3 shrink-0 text-primary"
              />
            </div>
            <div class="flex items-center gap-1.5 mt-0.5">
              <span class="text-xs text-muted/60 truncate">{{
                conv.lastMessagePreview || 'No messages'
              }}</span>
            </div>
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
</template>

<script setup lang="ts">
import { onMounted } from 'vue'
import { useChatStore } from '@renderer/stores/chat'

defineEmits<{
  select: [conversationId: string]
}>()

const chatStore = useChatStore()

onMounted(() => {
  chatStore.loadConversations()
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
