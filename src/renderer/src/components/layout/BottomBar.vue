<template>
  <div
    class="fixed bottom-0 inset-x-0 z-20 flex h-6 min-h-6 items-center gap-1 border-t border-default bg-elevated/50 px-3 text-xs text-muted"
  >
    <!-- Left side retired in WS19-4: branch info + branch actions now live in
         the top-bar Project Picker. -->
    <div class="ml-auto" />
    <!-- Global attention: background conversations awaiting a permission or
         question. Reuses the run-card focus path — a single indicator, not a
         second notification center (WS17-5). -->
    <UTooltip
      v-if="needsInputCount > 0"
      :text="`${needsInputCount} conversation${needsInputCount === 1 ? '' : 's'} waiting for your response`"
    >
      <button
        type="button"
        class="flex items-center gap-1.5 rounded px-1.5 text-warning hover:bg-warning/10 transition-colors cursor-pointer"
        aria-label="Conversations waiting for your response"
        @click="focusNeedsInput"
      >
        <span class="relative flex size-2 shrink-0">
          <span
            class="absolute inline-flex size-full rounded-full bg-warning opacity-75 animate-ping"
          />
          <span class="relative inline-flex size-2 rounded-full bg-warning" />
        </span>
        <span class="tabular-nums font-medium">{{ needsInputCount }} waiting</span>
      </button>
    </UTooltip>
    <WidgetHost />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useChatStore } from '@renderer/stores/chat'
import { useLayoutStore } from '@renderer/stores/layout'
import WidgetHost from './WidgetHost.vue'

// Global attention indicator for background conversations needing input.
const chatStore = useChatStore()
const layoutStore = useLayoutStore()
const needsInputCount = computed(() => chatStore.conversationsNeedingInput.length)
function focusNeedsInput(): void {
  const id = chatStore.conversationsNeedingInput[0]
  if (id) layoutStore.openConversationPanel(id)
}
</script>
