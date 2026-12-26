<template>
  <!-- Quiet density: suppress thinking + tool results (messages & rich UI only). -->
  <!-- Reasoning / thinking -->
  <UChatReasoning
    v-if="part.type === 'thinking' && !quiet"
    class="chat-entrance"
    :text="part.text"
    :streaming="streaming"
    icon="i-tabler-brain"
    :ui="{
      trigger: 'group flex w-full items-center gap-1.5 text-muted text-sm min-w-0',
      leading: 'inline-flex size-4 shrink-0 items-center justify-center',
      leadingIcon: 'block size-3.5',
      label: 'truncate leading-none'
    }"
  />

  <!-- Tool invocation (non-collapsible single-line row) — compact density -->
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
      :style="{ color: toolHue(part.toolName) }"
    />
    <span class="truncate">{{ part.summary }}</span>
    <UBadge
      v-if="part.count && part.count > 1"
      :label="`×${part.count}`"
      size="sm"
      variant="subtle"
      color="neutral"
      class="ml-0.5 shrink-0 tabular-nums"
    />
    <button
      v-if="cardIdFor(part)"
      class="shrink-0 inline-flex items-center gap-1 text-xs text-primary hover:text-highlighted transition-colors"
      v-bind="auxOpenListeners(() => layoutStore.openKanbanCardPanel(cardIdFor(part)!))"
      @click.stop="openCard(cardIdFor(part)!)"
    >
      <UIcon
        name="i-tabler-external-link"
        class="size-3"
      />
      Open card
    </button>
    <button
      v-if="docRefFor(part)"
      class="shrink-0 inline-flex items-center gap-1 text-xs text-primary hover:text-highlighted transition-colors"
      @click.stop="openDoc(docRefFor(part)!)"
    >
      <UIcon
        name="i-tabler-external-link"
        class="size-3"
      />
      Open doc
    </button>
    <UIcon
      v-if="part.filePath"
      name="i-tabler-external-link"
      class="size-3.5 shrink-0 opacity-50"
    />
  </div>

  <!-- Tool result (collapsible, using Nuxt UI ChatTool) -->
  <UChatTool
    v-else-if="part.type === 'tool-result' && part.content && !quiet"
    class="chat-entrance"
    :text="formatToolResultHeader(part)"
    :icon="part.isError ? 'i-tabler-circle-x' : 'i-tabler-circle-check'"
    :ui="part.isError ? { leadingIcon: 'text-error', label: 'text-error' } : undefined"
  >
    <ToolResultBody
      :blocks="parseToolResult(part.content, { toolName: '', truncated: part.truncated })"
      :is-error="part.isError"
      :exit-code="extractExitCode(part)"
      class="rounded bg-elevated p-2"
    />
  </UChatTool>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { ChatMessagePart } from '../../types'
import { useFileOpen } from '@renderer/composables/useFileOpen'
import { chatFileRoots } from '@renderer/composables/chatFileRoots'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { useWikiIndex } from '@renderer/composables/useWikiIndex'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import { useLayoutStore } from '@renderer/stores/layout'
import { useSettingsStore } from '@renderer/stores/settings'
import type { ChatVerbosityMode } from '@shared/settings/schema'
import { toolIcon, toolHue, toolCardId, toolDocRef } from '@renderer/utils/toolPartUi'
import { parseToolResult } from '@renderer/utils/toolResultBlocks'
import { extractExitCode, formatToolResultHeader } from '@renderer/utils/toolResultAttribution'
import ToolResultBody from './ToolResultBody.vue'
import { auxOpenListeners } from '@renderer/utils/auxOpen'

type RoundInnerPart = Extract<
  ChatMessagePart,
  { type: 'thinking' | 'tool-use' | 'tool-result' }
> & { count?: number }

defineProps<{
  part: RoundInnerPart
  streaming: boolean
}>()

const settingsStore = useSettingsStore()
const quiet = computed(
  () => (settingsStore.get('chat.verbosityMode') as ChatVerbosityMode) === 'quiet'
)

const { openChatFile } = useFileOpen()
const wikiPanel = useWikiPanel()
const wikiIndex = useWikiIndex()
const kanbanSidePanel = useKanbanSidePanel()
const layoutStore = useLayoutStore()

function cardIdFor(part: RoundInnerPart): string | null {
  if (part.type !== 'tool-use') return null
  return toolCardId(part.toolName, part.toolInput)
}

function docRefFor(part: RoundInnerPart): string | null {
  if (part.type !== 'tool-use') return null
  return toolDocRef(part.toolName, part.toolInput)
}

function openFile(filePath: string): void {
  void openChatFile(filePath, { roots: chatFileRoots() })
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
