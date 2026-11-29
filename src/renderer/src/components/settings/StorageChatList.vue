<template>
  <!-- A flat list inside the Chat history row: no box of its own, just dividers. -->
  <div class="divide-y divide-default pl-8">
    <UCollapsible
      v-for="chat in chats"
      :key="chat.hash"
      :open="openHashes.has(chat.hash)"
      @update:open="(value: boolean) => setOpen(chat, value)"
    >
      <div class="flex min-w-0 cursor-pointer items-start gap-1 py-1.5">
        <UButton
          icon="i-lucide-chevron-right"
          size="xs"
          color="neutral"
          variant="ghost"
          square
          :aria-label="`Show what ${chat.name}'s history holds`"
          :ui="{
            leadingIcon: ['transition-transform', openHashes.has(chat.hash) ? 'rotate-90' : '']
          }"
        />
        <div class="min-w-0 flex-1">
          <p
            class="break-all"
            :class="chat.owner === 'orphan' ? 'font-mono text-xs text-muted' : 'text-sm'"
          >
            {{ chat.name }}
          </p>
          <p class="flex flex-wrap items-center gap-1.5 text-xs tabular-nums text-muted">
            {{ formatDiskSize(chat.bytes) }}
            <UBadge
              v-if="chat.owner === 'orphan'"
              label="Orphaned"
              size="sm"
              color="warning"
              variant="subtle"
            />
            <UBadge
              v-else-if="chat.live"
              label="Open"
              size="sm"
              color="success"
              variant="subtle"
            />
            <UButton
              label="Compact"
              size="xs"
              color="neutral"
              variant="link"
              class="p-0"
              :loading="busy.has(`compact:${chat.hash}`)"
              @click.stop="requestCompact(chat)"
            />
          </p>
        </div>
      </div>

      <template #content>
        <div class="pb-2 pl-7 text-sm">
          <p
            v-if="details.get(chat.hash) === 'loading'"
            class="text-xs text-muted"
          >
            Reading…
          </p>
          <template v-else-if="detailOf(chat.hash)">
            <p class="text-xs text-muted mb-1">
              {{
                detailOf(chat.hash)!.reclaimableBytes > 0
                  ? `Compact gives back about ${formatDiskSize(detailOf(chat.hash)!.reclaimableBytes)}.`
                  : 'Already compact.'
              }}
            </p>
            <div
              v-for="part in detailOf(chat.hash)!.parts"
              :key="part.type"
              class="flex items-center gap-2 py-0.5"
            >
              <span class="min-w-0 flex-1 truncate text-muted">{{ partLabel(part.type) }}</span>
              <span class="text-xs text-dimmed tabular-nums">{{ part.count }} parts</span>
              <span class="text-right tabular-nums text-muted">
                {{ formatDiskSize(part.bytes) }}
              </span>
            </div>
          </template>
        </div>
      </template>
    </UCollapsible>
  </div>
</template>

<script setup lang="ts">
import { reactive } from 'vue'
import type { ChatDbDetail, ChatDbUsage } from '@shared/storage'
import { formatDiskSize } from '@shared/storage'
import { useStorage } from '@renderer/composables/useStorage'

defineProps<{ chats: ChatDbUsage[] }>()

const { busy, details, loadDetail, requestCompact } = useStorage()

/** Hashes of the dbs whose breakdown is open. */
const openHashes = reactive(new Set<string>())

/** Part sizes are read only when a db opens: it scans the whole table. */
function setOpen(chat: ChatDbUsage, value: boolean): void {
  if (value) {
    openHashes.add(chat.hash)
    void loadDetail(chat.hash)
  } else openHashes.delete(chat.hash)
}

function detailOf(hash: string): ChatDbDetail | null {
  const d = details.get(hash)
  return d && d !== 'loading' ? d : null
}

/** Message part types as people know them. Unknown types show as stored. */
const PART_LABELS: Record<string, string> = {
  text: 'Text',
  thinking: 'Thinking',
  'tool-use': 'Tool calls',
  'tool-result': 'Tool results',
  'diff-card': 'Diff cards',
  image: 'Images',
  'kanban-card': 'Card previews',
  'context-card': 'Context cards',
  artifact: 'Artifacts',
  plan: 'Plans'
}

function partLabel(type: string): string {
  return PART_LABELS[type] ?? type
}
</script>
