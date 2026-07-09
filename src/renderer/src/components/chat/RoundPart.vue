<template>
  <!-- Quiet density: suppress thinking + tool results (messages & rich UI only). -->
  <!-- Reasoning / thinking -->
  <UChatReasoning
    v-if="part.type === 'thinking' && !quiet"
    class="chat-entrance"
    :text="part.text"
    :streaming="streaming"
    icon="i-lucide-brain"
  />

  <!-- Tool invocation (non-collapsible single-line row) -->
  <div
    v-else-if="part.type === 'tool-use' && !quiet"
    class="chat-entrance chat-density-tool flex items-center gap-2 text-sm text-muted"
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
    <button
      v-if="cardIdFor(part)"
      class="shrink-0 inline-flex items-center gap-1 text-xs text-primary hover:text-primary/80 transition-colors"
      @click.stop="openCard(cardIdFor(part)!)"
    >
      <UIcon
        name="i-lucide-external-link"
        class="size-3"
      />
      Open card
    </button>
    <button
      v-if="docRefFor(part)"
      class="shrink-0 inline-flex items-center gap-1 text-xs text-primary hover:text-primary/80 transition-colors"
      @click.stop="openDoc(docRefFor(part)!)"
    >
      <UIcon
        name="i-lucide-external-link"
        class="size-3"
      />
      Open doc
    </button>
    <UIcon
      v-if="part.filePath"
      name="i-lucide-external-link"
      class="size-3.5 shrink-0 opacity-50"
    />
  </div>

  <!-- Tool result (collapsible, using Nuxt UI ChatTool) -->
  <UChatTool
    v-else-if="part.type === 'tool-result' && part.content && !quiet"
    class="chat-entrance"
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
import { computed } from 'vue'
import type { ChatMessagePart } from '../../types'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { useWikiIndex } from '@renderer/composables/useWikiIndex'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import { useLayoutStore } from '@renderer/stores/layout'
import { useSettingsStore } from '@renderer/stores/settings'
import type { ChatDensityMode } from '@shared/settings/schema'

type RoundInnerPart = Extract<
  ChatMessagePart,
  { type: 'thinking' | 'tool-use' | 'tool-result' }
> & { count?: number }

defineProps<{
  part: RoundInnerPart
  streaming: boolean
}>()

const settingsStore = useSettingsStore()
const quiet = computed(() => (settingsStore.get('chat.densityMode') as ChatDensityMode) === 'quiet')

const editorPanel = useEditorPanel()
const wikiPanel = useWikiPanel()
const wikiIndex = useWikiIndex()
const kanbanSidePanel = useKanbanSidePanel()
const layoutStore = useLayoutStore()

const KLERON_PREFIX = 'mcp__kleron__kleron_'

function toolIcon(toolName: string): string {
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'file_change'].includes(toolName)) {
    return 'i-lucide-file-pen'
  }
  if (toolName === 'Bash' || toolName === 'command_execution') return 'i-lucide-terminal'
  if (toolName === 'Read') return 'i-lucide-file-text'
  if (['Glob', 'Grep'].includes(toolName)) return 'i-lucide-search'

  if (toolName.startsWith(KLERON_PREFIX)) {
    const op = toolName.slice(KLERON_PREFIX.length)
    if (op.startsWith('kanban_') || op === 'open_card') return 'i-lucide-columns-3'
    if (op === 'wiki_search') return 'i-lucide-search'
    if (op.startsWith('wiki_') || op === 'open_doc') return 'i-lucide-book-open'
    if (op.startsWith('task_')) return 'i-lucide-circle-dot'
    if (op.startsWith('preview_')) return 'i-lucide-globe'
    if (op.startsWith('workstream_')) return 'i-lucide-git-branch'
    if (op === 'report_progress') return 'i-lucide-megaphone'
  }

  return 'i-lucide-wrench'
}

function cardIdFor(part: RoundInnerPart): string | null {
  if (part.type !== 'tool-use' || !part.toolName.startsWith(KLERON_PREFIX)) return null
  const op = part.toolName.slice(KLERON_PREFIX.length)
  if (op === 'kanban_delete_card') return null
  const taskId = part.toolInput?.taskId
  return typeof taskId === 'string' ? taskId : null
}

function docRefFor(part: RoundInnerPart): string | null {
  if (part.type !== 'tool-use' || !part.toolName.startsWith(KLERON_PREFIX)) return null
  const op = part.toolName.slice(KLERON_PREFIX.length)
  if (op.startsWith('wiki_')) {
    const name = part.toolInput?.name
    return typeof name === 'string' ? name : null
  }
  if (op === 'open_doc') {
    const path = part.toolInput?.path
    return typeof path === 'string' ? path : null
  }
  return null
}

function openFile(filePath: string): void {
  editorPanel.openFile(filePath)
}

function openCard(taskId: string): void {
  layoutStore.ensurePanel('kanban')
  kanbanSidePanel.openCard(taskId)
}

function openDoc(nameOrPath: string): void {
  const entry = wikiIndex.entryFor(nameOrPath)
  if (entry) {
    wikiPanel.openWiki(wikiIndex.pathForEntry(entry))
  } else {
    wikiPanel.openWiki(nameOrPath)
  }
}
</script>
