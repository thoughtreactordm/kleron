<template>
  <!-- The chat dbs inside the Chat history row: a nested InventoryList in the same row
       style. Rows don't expand; "What's inside" opens the part breakdown in a popover. -->
  <InventoryList
    :groups="[{ id: 'chats', items: chats }]"
    :columns="columns"
    :search-text="(c) => c.name"
    :empty="{ icon: 'i-tabler-message', title: 'No chat history' }"
  >
    <template #name-cell="{ row }">
      <div class="flex min-w-0 items-center gap-2">
        <span
          class="truncate"
          :class="row.original.owner === 'orphan' ? 'font-mono text-xs text-muted' : 'text-sm'"
          >{{ row.original.name }}</span
        >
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
      </div>
    </template>

    <template #size-cell="{ row }">
      <div class="text-right">
        <p class="text-sm tabular-nums">{{ formatDiskSize(row.original.bytes) }}</p>
        <p
          v-if="toFree(row.original)"
          class="text-xs text-muted tabular-nums"
        >
          {{ formatDiskSize(toFree(row.original)) }} to free
        </p>
      </div>
    </template>

    <template #control-cell="{ row }">
      <UPopover
        :open="insideHash === row.original.hash"
        :content="{ align: 'end' }"
        @update:open="(open: boolean) => !open && (insideHash = null)"
      >
        <template #anchor>
          <span class="inline-flex">
            <UDropdownMenu
              :items="menuItems(row.original)"
              :content="{ align: 'end', onCloseAutoFocus: keepPopoverOpen }"
            >
              <UButton
                icon="i-tabler-dots"
                variant="ghost"
                color="neutral"
                size="xs"
                :loading="busy.has(`compact:${row.original.hash}`)"
                :aria-label="`Actions for ${row.original.name}`"
              />
            </UDropdownMenu>
          </span>
        </template>

        <template #content>
          <div class="w-72 p-3 text-sm">
            <p class="type-item-title mb-1">What's inside</p>
            <p
              v-if="details.get(row.original.hash) === 'loading'"
              class="text-xs text-muted"
            >
              Reading…
            </p>
            <template v-else-if="detailOf(row.original.hash)">
              <p class="text-xs text-muted mb-2">
                {{
                  detailOf(row.original.hash)!.reclaimableBytes > 0
                    ? `Compact gives back about ${formatDiskSize(detailOf(row.original.hash)!.reclaimableBytes)}.`
                    : 'Already compact.'
                }}
              </p>
              <div
                v-for="part in detailOf(row.original.hash)!.parts"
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
      </UPopover>
    </template>
  </InventoryList>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import type { ChatDbDetail, ChatDbUsage } from '@shared/storage'
import { formatDiskSize } from '@shared/storage'
import { useStorage } from '@renderer/composables/useStorage'
import InventoryList from './InventoryList.vue'

/** InventoryList rows key on `id`; a chat db's is its folder hash. */
type ChatRow = ChatDbUsage & { id: string }

const props = defineProps<{ chats: ChatDbUsage[] }>()

const chats = computed<ChatRow[]>(() => props.chats.map((c) => ({ ...c, id: c.hash })))

const { busy, details, loadDetail, requestCompact } = useStorage()

const columns: TableColumn<ChatRow>[] = [
  { id: 'name' },
  { id: 'size', meta: { class: { td: 'w-28' } } },
  { id: 'control', meta: { class: { td: 'w-12 text-right' } } }
]

/** The chat whose "What's inside" popover is open. */
const insideHash = ref<string | null>(null)

/**
 * What this db gives back: all of it for an orphan (Delete orphaned), otherwise what
 * Compact frees once its breakdown has been read (that read scans the whole table).
 */
function toFree(chat: ChatRow): number {
  if (chat.owner === 'orphan') return chat.bytes
  return detailOf(chat.hash)?.reclaimableBytes ?? 0
}

function menuItems(chat: ChatRow): DropdownMenuItem[][] {
  return [
    [
      {
        label: 'Compact…',
        icon: 'i-tabler-arrows-diagonal-minimize-2',
        onSelect: () => requestCompact(chat)
      }
    ],
    [
      {
        label: "What's inside",
        icon: 'i-tabler-list-tree',
        onSelect: () => {
          insideHash.value = chat.hash
          void loadDetail(chat.hash)
        }
      }
    ]
  ]
}

// The menu hands focus back to ⋯ as it closes, which the popover reads as a focus
// outside and shuts on. Keep focus where it is while the popover is opening.
function keepPopoverOpen(e: Event): void {
  if (insideHash.value) e.preventDefault()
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
