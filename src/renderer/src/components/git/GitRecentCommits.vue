<template>
  <div>
    <p class="text-xs font-medium uppercase tracking-widest text-muted mb-1">Recent Commits</p>
    <div class="space-y-0">
      <div
        v-if="gitStore.commitLog.length === 0"
        class="text-xs text-muted italic"
      >
        No commits yet
      </div>
      <UContextMenu
        v-for="entry in gitStore.commitLog"
        :key="entry.hash"
        :items="getCommitContextItems(entry)"
      >
        <div class="flex items-baseline gap-2 py-0.5 group rounded px-1 hover:bg-elevated/50">
          <a
            v-if="commitUrl(entry.fullHash)"
            :href="commitUrl(entry.fullHash)!"
            target="_blank"
            class="text-primary shrink-0 font-mono text-xs hover:underline cursor-grab"
            draggable="true"
            @click.prevent="openExternal(commitUrl(entry.fullHash)!)"
            @dragstart="handleCommitDrag(entry, $event)"
            >{{ entry.hash }}</a
          >
          <span
            v-else
            class="text-primary shrink-0 font-mono text-xs cursor-grab"
            draggable="true"
            @dragstart="handleCommitDrag(entry, $event)"
            >{{ entry.hash }}</span
          >
          <UTooltip :text="entry.message">
            <span
              class="flex-1 text-xs truncate"
              :title="entry.message"
              >{{ entry.message }}</span
            >
          </UTooltip>
          <UTooltip
            v-if="entry.refs"
            :text="entry.refs"
          >
            <span
              class="text-xs text-warning truncate max-w-24 shrink-0"
              :title="entry.refs"
              >{{ entry.refs }}</span
            >
          </UTooltip>
          <span class="text-xs text-muted shrink-0 opacity-0 group-hover:opacity-100">{{
            relativeTime(entry.date)
          }}</span>
        </div>
      </UContextMenu>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useGitStore } from '@renderer/stores/git'
import type { ContextCard } from '@shared/contextCards'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import type { ContextMenuItem } from '@nuxt/ui'

interface CommitEntry {
  hash: string
  fullHash: string
  message: string
  date: string
  refs: string
}

defineProps<{
  /** Resolves a commit's GitHub URL, or null when no GitHub remote. */
  commitUrl: (fullHash: string) => string | null
}>()

const gitStore = useGitStore()
const contextCardsStore = useContextCardsStore()

function relativeTime(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime()
  const m = Math.floor(diff / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.floor(h / 24)
  if (d < 30) return `${d}d ago`
  return `${Math.floor(d / 30)}mo ago`
}

function openExternal(url: string): void {
  window.open(url, '_blank')
}

function pinCommitToChat(entry: CommitEntry): void {
  const card: ContextCard = {
    id: crypto.randomUUID(),
    type: 'git-diff',
    title: `${entry.hash} — ${entry.message}`,
    summary: `Commit ${entry.fullHash}`,
    content: `${entry.hash} ${entry.message}`,
    source: {
      panelId: 'git-panel',
      metadata: { commitHash: entry.fullHash, commitMessage: entry.message, date: entry.date }
    },
    pinned: true,
    createdAt: Date.now()
  }
  contextCardsStore.add(card)
}

function getCommitContextItems(entry: CommitEntry): ContextMenuItem[][] {
  return [
    [
      {
        label: 'Pin to Chat',
        icon: 'i-lucide-pin',
        onSelect: () => pinCommitToChat(entry)
      }
    ]
  ]
}

function handleCommitDrag(entry: CommitEntry, event: DragEvent): void {
  if (!event.dataTransfer) return
  const card: ContextCard = {
    id: crypto.randomUUID(),
    type: 'git-diff',
    title: `${entry.hash} — ${entry.message}`,
    summary: `Commit ${entry.fullHash}`,
    content: `${entry.hash} ${entry.message}`,
    source: {
      panelId: 'git-panel',
      metadata: { commitHash: entry.fullHash, commitMessage: entry.message, date: entry.date }
    },
    pinned: true,
    createdAt: Date.now()
  }
  event.dataTransfer.setData(CONTEXT_CARD_MIME, JSON.stringify(card))
  event.dataTransfer.setData('text/plain', `${entry.hash} ${entry.message}`)
  event.dataTransfer.effectAllowed = 'copy'
}
</script>
