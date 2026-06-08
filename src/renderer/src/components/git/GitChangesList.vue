<template>
  <div :class="containerClass">
    <div class="flex items-center justify-between mb-1">
      <p class="text-xs font-medium uppercase tracking-widest text-muted">
        {{ title }} ({{ entries.length }})
      </p>
      <UButton
        v-if="entries.length > 0"
        :label="bulkLabel"
        size="xs"
        variant="ghost"
        color="neutral"
        @click="emit('bulk')"
      />
    </div>
    <div
      v-if="entries.length === 0"
      class="text-xs text-muted italic"
    >
      {{ emptyLabel }}
    </div>
    <ul
      v-else
      class="space-y-px"
    >
      <UContextMenu
        v-for="entry in entries"
        :key="section + '-' + entry.path"
        :items="getFileContextItems(entry.path, section)"
      >
        <li
          class="flex items-center gap-1.5 group cursor-grab rounded px-1 py-px hover:bg-elevated/50"
          draggable="true"
          @dragstart="handleFileDrag(entry.path, section, $event)"
        >
          <span
            class="text-xs font-mono w-4 shrink-0 text-center"
            :class="statusColorFromCode(entry.status)"
            >{{ entry.status }}</span
          >
          <UTooltip :text="entry.path">
            <button
              class="flex-1 text-left text-xs truncate hover:text-primary transition-colors"
              :title="entry.path"
              @click="emit('file-click', entry.path)"
            >
              {{ fileName(entry.path) }}
            </button>
          </UTooltip>
          <span class="text-xs text-muted truncate max-w-24 hidden @md:inline">{{
            dirName(entry.path)
          }}</span>
          <UTooltip text="Discard changes">
            <UButton
              v-if="entry.status !== '?'"
              icon="i-lucide-rotate-ccw"
              size="xs"
              variant="ghost"
              color="neutral"
              title="Discard changes"
              class="opacity-0 group-hover:opacity-100 shrink-0"
              @click="emit('discard', entry.path)"
            />
          </UTooltip>
          <UTooltip :text="section === 'staged' ? 'Unstage' : 'Stage'">
            <UButton
              :icon="section === 'staged' ? 'i-lucide-minus' : 'i-lucide-plus'"
              size="xs"
              variant="ghost"
              color="neutral"
              :title="section === 'staged' ? 'Unstage' : 'Stage'"
              class="opacity-0 group-hover:opacity-100 shrink-0"
              @click="emit('toggle', entry.path)"
            />
          </UTooltip>
        </li>
      </UContextMenu>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { basename, dirname } from 'path-browserify'
import type { ContextCard } from '@shared/contextCards'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import type { ContextMenuItem } from '@nuxt/ui'

interface GitFileEntry {
  path: string
  status: string
}

defineProps<{
  section: 'staged' | 'unstaged'
  entries: GitFileEntry[]
  title: string
  bulkLabel: string
  emptyLabel: string
  containerClass?: string
}>()

const emit = defineEmits<{
  (e: 'bulk'): void
  (e: 'file-click', path: string): void
  (e: 'discard', path: string): void
  (e: 'toggle', path: string): void
}>()

const contextCardsStore = useContextCardsStore()

function fileName(filepath: string): string {
  return basename(filepath)
}

function dirName(filepath: string): string {
  const d = dirname(filepath)
  return d === '.' ? '' : d
}

function statusColorFromCode(code: string): string {
  switch (code) {
    case 'A':
      return 'text-success'
    case 'D':
      return 'text-error'
    case 'R':
      return 'text-info'
    case '?':
      return 'text-muted'
    default:
      return 'text-warning'
  }
}

function pinFileToChat(file: string, section: 'staged' | 'unstaged'): void {
  const name = fileName(file)
  const changeType = section === 'staged' ? 'staged' : 'modified'
  const card: ContextCard = {
    id: crypto.randomUUID(),
    type: 'git-diff',
    title: `${name} (${changeType})`,
    summary: `Git diff for ${file}`,
    content: file,
    source: {
      panelId: 'git-panel',
      metadata: { filePath: file, changeType: section }
    },
    pinned: true,
    createdAt: Date.now()
  }
  contextCardsStore.add(card)
}

function getFileContextItems(file: string, section: 'staged' | 'unstaged'): ContextMenuItem[][] {
  return [
    [
      {
        label: 'Pin to Chat',
        icon: 'i-lucide-pin',
        onSelect: () => pinFileToChat(file, section)
      }
    ]
  ]
}

function handleFileDrag(file: string, section: 'staged' | 'unstaged', event: DragEvent): void {
  if (!event.dataTransfer) return
  const name = fileName(file)
  const changeType = section === 'staged' ? 'staged' : 'modified'
  const card: ContextCard = {
    id: crypto.randomUUID(),
    type: 'git-diff',
    title: `${name} (${changeType})`,
    summary: `Git diff for ${file}`,
    content: file,
    source: {
      panelId: 'git-panel',
      metadata: { filePath: file, changeType: section }
    },
    pinned: true,
    createdAt: Date.now()
  }
  event.dataTransfer.setData(CONTEXT_CARD_MIME, JSON.stringify(card))
  event.dataTransfer.setData('text/plain', file)
  event.dataTransfer.effectAllowed = 'copy'
}
</script>
