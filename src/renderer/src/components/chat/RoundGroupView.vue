<template>
  <UChatReasoning
    v-if="group.kind === 'thinking'"
    class="chat-entrance"
    :text="group.part.text"
    :streaming="streaming"
    icon="i-lucide-brain"
    :ui="{
      trigger: 'group flex w-full items-center gap-1.5 text-muted text-sm min-w-0',
      leading: 'inline-flex size-4 shrink-0 items-center justify-center',
      leadingIcon: 'block size-3.5',
      label: 'truncate leading-none'
    }"
  />

  <ChatToolCard
    v-else-if="group.kind === 'tool-card'"
    class="chat-entrance"
    :tool-use="group.toolUse"
    :result="group.result"
    :thinking="group.thinking"
    :streaming="streaming"
    :keep-expanded="keepExpanded"
  />

  <UChatTool
    v-else-if="group.kind === 'tool-result' && group.part.content"
    class="chat-entrance"
    :text="group.part.isError ? 'Error' : 'Result'"
    :icon="group.part.isError ? 'i-lucide-x-circle' : 'i-lucide-check-circle'"
    :ui="group.part.isError ? { leadingIcon: 'text-error', label: 'text-error' } : undefined"
  >
    <pre class="text-xs text-muted overflow-x-auto rounded bg-elevated p-2 max-h-40">{{
      group.part.content
    }}</pre>
  </UChatTool>
</template>

<script setup lang="ts">
import type { RoundGroup } from '@renderer/composables/useMessageSegments'
import ChatToolCard from './ChatToolCard.vue'

defineProps<{
  group: RoundGroup
  streaming: boolean
  /** When true, tool-card bodies stay open after the turn finishes (spacious). */
  keepExpanded?: boolean
}>()
</script>
