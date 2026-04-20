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
    :class="{ 'cursor-pointer hover:text-default transition-colors': !!part.filePath }"
    :role="part.filePath ? 'button' : undefined"
    :tabindex="part.filePath ? 0 : undefined"
    @click="part.filePath && openFile(part.filePath)"
    @keydown.enter="part.filePath && openFile(part.filePath)"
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
    <UIcon
      v-if="part.filePath"
      name="i-lucide-external-link"
      class="size-3.5 shrink-0 opacity-50"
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
import { useEditorPanel } from '@renderer/composables/useEditorPanel'

type RoundInnerPart = Extract<
  ChatMessagePart,
  { type: 'thinking' | 'tool-use' | 'tool-result' }
> & { count?: number }

defineProps<{
  part: RoundInnerPart
  streaming: boolean
}>()

const editorPanel = useEditorPanel()

function toolIcon(toolName: string): string {
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'file_change'].includes(toolName)) {
    return 'i-lucide-file-pen'
  }
  if (toolName === 'Bash' || toolName === 'command_execution') return 'i-lucide-terminal'
  if (toolName === 'Read') return 'i-lucide-file-text'
  if (['Glob', 'Grep'].includes(toolName)) return 'i-lucide-search'
  return 'i-lucide-wrench'
}

function openFile(filePath: string): void {
  editorPanel.openFile(filePath)
}
</script>
