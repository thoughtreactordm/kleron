<template>
  <!-- Reasoning / thinking -->
  <UChatReasoning
    v-if="part.type === 'thinking'"
    :text="part.text"
    :streaming="streaming"
    icon="i-lucide-brain"
  />

  <!-- Tool invocation (non-collapsible single-line row) -->
  <div
    v-else-if="part.type === 'tool-use'"
    class="flex items-center gap-2 text-sm text-muted"
  >
    <UIcon
      :name="toolIcon(part.toolName)"
      class="size-4 shrink-0"
    />
    <span class="truncate">{{ part.summary }}</span>
    <UBadge
      v-if="part.count && part.count > 1"
      :label="`×${part.count}`"
      size="sm"
      variant="subtle"
      color="neutral"
      class="ml-0.5 shrink-0 font-mono"
    />
  </div>

  <!-- Tool result (collapsible, using Nuxt UI ChatTool) -->
  <UChatTool
    v-else-if="part.type === 'tool-result' && part.content"
    :text="part.isError ? 'Error' : 'Result'"
    :icon="part.isError ? 'i-lucide-x-circle' : 'i-lucide-check-circle'"
    :ui="part.isError ? { leadingIcon: 'text-error', label: 'text-error' } : undefined"
  >
    <pre class="text-xs text-muted overflow-x-auto rounded bg-elevated p-2 max-h-40">{{
      part.content
    }}</pre>
  </UChatTool>
</template>

<script setup lang="ts">
import type { ChatMessagePart } from '../../types'

type RoundInnerPart = Extract<
  ChatMessagePart,
  { type: 'thinking' | 'tool-use' | 'tool-result' }
> & { count?: number }

defineProps<{
  part: RoundInnerPart
  streaming: boolean
}>()

function toolIcon(toolName: string): string {
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(toolName)) {
    return 'i-lucide-file-pen'
  }
  if (toolName === 'Bash') return 'i-lucide-terminal'
  if (toolName === 'Read') return 'i-lucide-file-text'
  if (['Glob', 'Grep'].includes(toolName)) return 'i-lucide-search'
  return 'i-lucide-wrench'
}
</script>
