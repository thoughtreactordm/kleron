<template>
  <div class="flex-1 min-h-0 flex flex-col overflow-hidden">
    <!-- Streams header: column customization (the "highly customizable" surface) -->
    <div class="flex items-center gap-2 px-3 py-1.5 border-b border-default shrink-0">
      <span class="type-supporting text-muted">
        {{ groups.length }} {{ groups.length === 1 ? 'stream' : 'streams' }}
      </span>
      <UDropdownMenu
        :items="columnMenuItems"
        :content="{ align: 'end' }"
        :ui="{ content: 'w-44' }"
        class="ml-auto"
      >
        <UTooltip text="Show or hide table columns">
          <UButton
            size="xs"
            variant="ghost"
            color="neutral"
            icon="i-lucide-table-2"
            label="Columns"
            trailing-icon="i-lucide-chevron-down"
          />
        </UTooltip>
      </UDropdownMenu>
    </div>

    <!-- One collapsible table per workstream (+ an unassigned bucket) -->
    <div class="flex-1 min-h-0 overflow-auto px-3 py-2 space-y-2">
      <UCollapsible
        v-for="group in groups"
        :key="group.key"
        :default-open="true"
      >
        <template #default="{ open: isOpen }">
          <div class="flex items-center gap-1.5 px-1 py-1.5 w-full cursor-pointer select-none">
            <UIcon
              :name="isOpen ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
              class="size-3.5 text-muted shrink-0"
            />
            <span
              v-if="group.workstream"
              class="type-supporting inline-flex items-center rounded-sm px-1.5 py-0.5 ring-1 ring-inset font-medium"
              :class="workstreamColorClasses(group.workstream.color).badge"
            >
              {{ group.workstream.tag }}
            </span>
            <span class="type-item-title text-highlighted truncate">
              {{ group.workstream ? group.workstream.name : 'Unassigned' }}
            </span>
            <UBadge
              :label="String(group.cards.length)"
              variant="soft"
              color="neutral"
              size="sm"
            />
          </div>
        </template>

        <template #content>
          <UTable
            :data="group.cards"
            :columns="tableColumns"
            :column-visibility="columnVisibility"
            :get-row-id="getRowId"
            :empty="filterEmpty ? 'No matching cards' : 'No cards in this stream'"
            :ui="{ td: 'py-2', th: 'py-2', root: 'rounded-lg ring ring-default' }"
            class="text-sm"
            @select="onSelect"
          >
            <template #workstreamId-cell="{ row }">
              <span
                v-if="row.original.workstreamId"
                class="type-supporting font-mono text-muted"
              >
                {{ row.original.workstreamId }}
              </span>
              <span
                v-else
                class="text-dimmed"
                >—</span
              >
            </template>

            <template #title-cell="{ row }">
              <span class="text-default">{{ row.original.title }}</span>
            </template>

            <template #status-cell="{ row }">
              <UBadge
                :label="statusTitle(row.original.status)"
                variant="soft"
                color="neutral"
                size="sm"
              />
            </template>

            <template #priority-cell="{ row }">
              <span
                v-if="row.original.priority !== 'none'"
                class="inline-flex items-center gap-1"
              >
                <UIcon
                  :name="priorityIcon(row.original.priority)"
                  :class="['size-3.5', priorityColor(row.original.priority)]"
                />
                <span class="capitalize">{{ row.original.priority }}</span>
              </span>
              <span
                v-else
                class="text-dimmed"
                >—</span
              >
            </template>

            <template #agent-cell="{ row }">
              <span
                v-if="agentOf(row.original)"
                class="text-muted truncate"
              >
                {{ agentOf(row.original) }}
              </span>
              <span
                v-else
                class="text-dimmed"
                >—</span
              >
            </template>

            <template #deps-cell="{ row }">
              <div
                v-if="(row.original.workstreamDependsOn ?? []).length"
                class="flex flex-wrap items-center gap-1"
              >
                <UTooltip
                  v-for="dep in row.original.workstreamDependsOn"
                  :key="dep"
                  :text="`Depends on ${kanban.workstreamByTag(dep)?.name ?? dep}`"
                >
                  <span
                    class="type-supporting inline-flex items-center gap-1 rounded-sm px-1 py-0.5 ring-1 ring-inset leading-none"
                    :class="workstreamColorClasses(kanban.workstreamByTag(dep)?.color).badge"
                  >
                    <UIcon
                      name="i-lucide-link"
                      class="size-3 shrink-0"
                    />
                    {{ dep }}
                  </span>
                </UTooltip>
              </div>
              <span
                v-else
                class="text-dimmed"
                >—</span
              >
            </template>

            <template #updated-cell="{ row }">
              <span class="text-muted">{{ relativeUpdated(row.original.updated) }}</span>
            </template>
          </UTable>
        </template>
      </UCollapsible>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { TableColumn, TableRow, DropdownMenuItem } from '@nuxt/ui'
import type { KanbanCard, KanbanColumn, Workstream } from '@shared/kanban'
import { useKanbanStore, UNASSIGNED_WORKSTREAM } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { workstreamColorClasses } from '@renderer/utils/workstreamColor'

const props = defineProps<{
  /** Workstreams in registry order (drives one table each). */
  workstreams: Workstream[]
  /** Board cards already filtered by the panel search (excludes triage). */
  cards: KanbanCard[]
  /** Board columns — for resolving a card's status id to its display title. */
  columns: KanbanColumn[]
  /** Whether the panel's search filter is active (tunes the empty-state copy). */
  filterEmpty?: boolean
}>()

const emit = defineEmits<{ edit: [card: KanbanCard] }>()

const kanban = useKanbanStore()
const settingsStore = useSettingsStore()

// ── columns ─────────────────────────────────────────────────────────────────
// Each table renders the same column set; cells are filled via the matching
// `#<id>-cell` slots above. The ids double as the `columnVisibility` keys.
const STREAM_COLUMN_META: { id: string; label: string }[] = [
  { id: 'workstreamId', label: 'ID' },
  { id: 'title', label: 'Title' },
  { id: 'status', label: 'Status' },
  { id: 'priority', label: 'Priority' },
  { id: 'agent', label: 'Agent' },
  { id: 'deps', label: 'Depends on' },
  { id: 'updated', label: 'Updated' }
]

const tableColumns: TableColumn<KanbanCard>[] = STREAM_COLUMN_META.map((c) => ({
  id: c.id,
  header: c.label
}))

// Per-column visibility persists to `workstreams.streamsColumns` (W2 pref): a
// column is visible unless explicitly stored `false`. Shared across every stream
// table so toggling once applies everywhere.
const columnVisibility = computed<Record<string, boolean>>(
  () => settingsStore.get('workstreams.streamsColumns') ?? {}
)

function isColumnVisible(id: string): boolean {
  return columnVisibility.value[id] !== false
}

function setColumnVisible(id: string, visible: boolean): void {
  settingsStore.set('workstreams.streamsColumns', { ...columnVisibility.value, [id]: visible })
}

// Checkbox menu mirrors the board toolbar's Columns menu; kept open on toggle so
// several columns can be flipped in one pass.
const columnMenuItems = computed<DropdownMenuItem[]>(() => [
  { label: 'Table columns', type: 'label' },
  ...STREAM_COLUMN_META.map(
    (c): DropdownMenuItem => ({
      label: c.label,
      type: 'checkbox',
      checked: isColumnVisible(c.id),
      onUpdateChecked: (checked: boolean) => setColumnVisible(c.id, checked),
      onSelect: (e: Event) => e.preventDefault()
    })
  )
])

// ── grouping ──────────────────────────────────────────────────────────────────
const statusOrder = computed<Record<string, number>>(() => {
  const map: Record<string, number> = {}
  props.columns.forEach((c, i) => (map[c.id] = i))
  return map
})

function compareCards(a: KanbanCard, b: KanbanCard): number {
  const sa = statusOrder.value[a.status] ?? Number.MAX_SAFE_INTEGER
  const sb = statusOrder.value[b.status] ?? Number.MAX_SAFE_INTEGER
  if (sa !== sb) return sa - sb
  if (a.order !== b.order) return a.order - b.order
  return a.created.localeCompare(b.created)
}

interface StreamGroup {
  key: string
  workstream: Workstream | null
  cards: KanbanCard[]
}

/**
 * One group per workstream (registry order) plus a trailing Unassigned bucket
 * when any card lacks a stream (or points at a deleted one). Empty workstreams
 * still render so the structure stays visible; the unassigned bucket only shows
 * when it has cards.
 */
const groups = computed<StreamGroup[]>(() => {
  const byTag = new Map<string, KanbanCard[]>()
  for (const w of props.workstreams) byTag.set(w.tag, [])
  const unassigned: KanbanCard[] = []

  for (const card of props.cards) {
    const bucket = card.workstream ? byTag.get(card.workstream) : undefined
    if (bucket) bucket.push(card)
    else unassigned.push(card)
  }

  const result: StreamGroup[] = props.workstreams.map((w) => ({
    key: w.tag,
    workstream: w,
    cards: [...(byTag.get(w.tag) ?? [])].sort(compareCards)
  }))
  if (unassigned.length) {
    result.push({
      key: UNASSIGNED_WORKSTREAM,
      workstream: null,
      cards: [...unassigned].sort(compareCards)
    })
  }
  return result
})

// ── cell helpers ──────────────────────────────────────────────────────────────
const PRIORITY_ICONS: Record<string, string> = {
  low: 'i-lucide-chevron-down',
  medium: 'i-lucide-equal',
  high: 'i-lucide-chevron-up',
  urgent: 'i-lucide-chevrons-up'
}
const PRIORITY_COLORS: Record<string, string> = {
  low: 'text-green-500',
  medium: 'text-yellow-500',
  high: 'text-orange-500',
  urgent: 'text-red-500'
}

function priorityIcon(p: string): string {
  return PRIORITY_ICONS[p] ?? ''
}
function priorityColor(p: string): string {
  return PRIORITY_COLORS[p] ?? 'text-dimmed'
}

function statusTitle(status: string): string {
  return props.columns.find((c) => c.id === status)?.title ?? status
}

/** Orchestration `agent` lives untyped in `card.extra` (see KanbanCard meta). */
function agentOf(card: KanbanCard): string {
  const agent = card.extra?.agent
  return typeof agent === 'string' ? agent : ''
}

function relativeUpdated(iso: string): string {
  const then = Date.parse(iso)
  if (Number.isNaN(then)) return ''
  const diff = Date.now() - then
  const MIN = 60_000
  const HOUR = 3_600_000
  const DAY = 86_400_000
  if (diff < MIN) return 'just now'
  if (diff < HOUR) return `${Math.floor(diff / MIN)}m ago`
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h ago`
  if (diff < 7 * DAY) return `${Math.floor(diff / DAY)}d ago`
  return new Date(then).toLocaleDateString()
}

function getRowId(card: KanbanCard): string {
  return card.taskId
}

function onSelect(_e: Event, row: TableRow<KanbanCard>): void {
  emit('edit', row.original)
}
</script>
