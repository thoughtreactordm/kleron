<template>
  <UTable
    v-model:expanded="expanded"
    :data="chats"
    :columns="columns"
    :get-row-id="(chat: ChatDbUsage) => chat.hash"
    :ui="{
      root: 'ml-6 rounded-md ring ring-default bg-default',
      thead: 'hidden',
      td: 'py-1.5 px-2 align-top whitespace-normal'
    }"
  >
    <template #name-cell="{ row }">
      <div class="flex min-w-0 items-start gap-1">
        <UButton
          icon="i-lucide-chevron-right"
          size="xs"
          color="neutral"
          variant="ghost"
          square
          :aria-label="`Show what ${row.original.name}'s history holds`"
          :ui="{ leadingIcon: ['transition-transform', row.getIsExpanded() ? 'rotate-90' : ''] }"
          @click="toggle(row)"
        />
        <div class="min-w-0 flex-1">
          <p
            class="break-all"
            :class="row.original.owner === 'orphan' ? 'font-mono text-xs text-muted' : 'text-sm'"
          >
            {{ row.original.name }}
          </p>
          <p class="flex flex-wrap items-center gap-1.5 text-xs tabular-nums text-muted">
            {{ formatDiskSize(row.original.bytes) }}
            <UBadge
              v-if="row.original.owner === 'orphan'"
              label="Orphaned"
              size="sm"
              color="warning"
              variant="subtle"
            />
            <UBadge
              v-else-if="row.original.live"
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
              :loading="busy.has(`compact:${row.original.hash}`)"
              @click="requestCompact(row.original)"
            />
          </p>
        </div>
      </div>
    </template>

    <template #expanded="{ row }">
      <div class="pl-7 text-sm">
        <p
          v-if="details.get(row.original.hash) === 'loading'"
          class="text-muted"
        >
          Reading…
        </p>
        <template v-else-if="detailOf(row.original.hash)">
          <p class="text-xs text-muted mb-1">
            Compact gives back about
            {{ formatDiskSize(detailOf(row.original.hash)!.reclaimableBytes) }}.
          </p>
          <div
            v-for="part in detailOf(row.original.hash)!.parts"
            :key="part.type"
            class="flex items-center gap-2 py-0.5"
          >
            <span class="min-w-0 flex-1 truncate">{{ partLabel(part.type) }}</span>
            <span class="text-xs text-dimmed tabular-nums">{{ part.count }} parts</span>
            <span class="text-right tabular-nums text-muted">
              {{ formatDiskSize(part.bytes) }}
            </span>
          </div>
        </template>
      </div>
    </template>
  </UTable>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import type { TableColumn, TableRow } from '@nuxt/ui'
import type { ChatDbDetail, ChatDbUsage } from '@shared/storage'
import { formatDiskSize } from '@shared/storage'
import { useStorage } from '@renderer/composables/useStorage'

defineProps<{ chats: ChatDbUsage[] }>()

const { busy, details, loadDetail, requestCompact } = useStorage()

const columns: TableColumn<ChatDbUsage>[] = [{ id: 'name' }]

const expanded = ref<Record<string, boolean>>({})

/** Part sizes are read only when a row opens: it scans the whole table. */
function toggle(row: TableRow<ChatDbUsage>): void {
  if (!row.getIsExpanded()) void loadDetail(row.original.hash)
  row.toggleExpanded()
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
