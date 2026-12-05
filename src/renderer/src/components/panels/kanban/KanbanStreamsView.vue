<template>
  <div class="flex-1 min-h-0 flex flex-col overflow-hidden">
    <!-- Streams header: column customization (the "highly customizable" surface) -->
    <div class="flex items-center gap-2 px-3 py-1.5 border-b border-default shrink-0">
      <span class="type-supporting text-muted">
        {{ groups.length }} {{ groups.length === 1 ? 'stream' : 'streams' }}
      </span>
      <div class="ml-auto flex items-center gap-1">
        <UButton
          v-if="sorting.length || isPinned"
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-list-restart"
          label="Reset view"
          @click="resetView"
        />
        <UButton
          size="xs"
          variant="ghost"
          color="neutral"
          :icon="anyOpen ? 'i-lucide-chevrons-down-up' : 'i-lucide-chevrons-up-down'"
          :label="anyOpen ? 'Collapse all' : 'Show all'"
          @click="toggleAll"
        />
        <UDropdownMenu
          :items="columnMenuItems"
          :content="{ align: 'end' }"
          :ui="{ content: 'w-44' }"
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
    </div>

    <!-- One collapsible table per workstream (+ an unassigned bucket). The stream
         list is windowed: only the collapsibles within/near the viewport mount
         (outer virtualization via useVirtualizer over the scroll container), so a
         project with many streams — or "expand all" — never mounts every table at
         once. Each open table further virtualizes its own rows within its capped
         scroll; collapsed groups unmount their table (v-if). Uniform fixed column
         widths keep the stacked tables reading as one aligned grid. -->
    <!-- One menu for the whole list. UTable owns the `<tr>`, so the row can't be
         wrapped directly; the right-clicked row is resolved on `contextmenu` and
         the items are built then. Right-clicks anywhere else stop here so the
         table header and empty state keep the app menu. -->
    <UContextMenu
      :items="streamMenuOpen ? streamMenuItems : []"
      :content="{ onCloseAutoFocus: preventContextMenuFocusRestore }"
      @update:open="onStreamMenuOpen"
    >
      <div
        ref="scrollParent"
        class="flex-1 min-h-0 overflow-auto px-3 py-2"
        @pointerenter="actions.preloadAgents()"
        @contextmenu.capture="onStreamContextCapture"
      >
        <div
          class="relative w-full"
          :style="{ height: `${totalSize}px` }"
        >
          <div
            v-for="{ vRow, group } in virtualGroups"
            :key="group.key"
            :ref="measureRow"
            :data-index="vRow.index"
            class="absolute inset-x-0 top-0 pb-2"
            :style="{ transform: `translateY(${vRow.start}px)` }"
          >
            <!-- Header is a plain toggle (no height animation): animating several
               tables at once thrashed the outer virtualizer's ResizeObserver. The
               table simply unmounts when collapsed (v-if), same as before. -->
            <div class="flex w-full items-center gap-1 px-1 py-1">
              <button
                type="button"
                class="flex min-w-0 flex-1 cursor-pointer select-none items-center gap-1.5 py-0.5 text-left"
                :aria-expanded="isOpen(group.key)"
                @click="setOpen(group.key, !isOpen(group.key))"
              >
                <UIcon
                  :name="isOpen(group.key) ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
                  class="size-3.5 text-muted shrink-0"
                />
                <UBadge
                  v-if="group.workstream"
                  :color="workstreamBadgeColor(group.workstream.color)"
                  variant="subtle"
                  :label="group.workstream.tag"
                  class="rounded-sm px-1.5 py-0.5 text-xs font-medium"
                />
                <UBadge
                  v-if="group.workstream?.ticketKey"
                  icon="i-lucide-ticket"
                  color="neutral"
                  variant="outline"
                  :label="group.workstream.ticketKey"
                  class="rounded-sm px-1.5 py-0.5 text-xs font-mono font-medium"
                />
                <span class="type-item-title text-highlighted truncate">
                  {{ group.workstream ? group.workstream.name : 'Unassigned' }}
                </span>
                <UBadge
                  :label="String(group.cards.length)"
                  variant="soft"
                  color="neutral"
                  size="sm"
                />
              </button>
              <UTooltip
                v-if="group.workstream"
                text="Copy status summary"
              >
                <UButton
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  icon="i-lucide-clipboard-list"
                  :aria-label="`Copy status summary for ${group.workstream.name}`"
                  data-testid="stream-copy-summary-btn"
                  @click.stop="void copyWorkstreamStatusSummary(group.workstream)"
                />
              </UTooltip>
            </div>

            <UTable
              v-if="isOpen(group.key)"
              v-model:sorting="sorting"
              v-model:column-pinning="columnPinning"
              :data="group.cards"
              :columns="tableColumns"
              :column-visibility="columnVisibility"
              :get-row-id="getRowId"
              :meta="{ class: { tr: 'group' } }"
              :virtualize="{ estimateSize: 44, overscan: 10 }"
              sticky="header"
              :empty="filterEmpty ? 'No matching cards' : 'No cards in this stream'"
              :ui="{
                root: 'rounded-lg ring ring-default max-h-[22rem]',
                base: 'min-w-full table-fixed',
                th: 'py-1.5 px-3',
                td: 'py-2 px-3'
              }"
              class="text-sm"
              :on-contextmenu="onRowContextMenu"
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
                <span class="block truncate text-default">{{ row.original.title }}</span>
              </template>

              <template #wave-cell="{ row }">
                <UBadge
                  v-if="row.original.wave"
                  :label="row.original.wave"
                  icon="i-lucide-layers"
                  variant="soft"
                  color="neutral"
                  size="sm"
                  class="max-w-full"
                  :ui="{ label: 'truncate' }"
                />
                <span
                  v-else
                  class="text-dimmed"
                  >—</span
                >
              </template>

              <template #status-cell="{ row }">
                <UBadge
                  :label="statusTitle(row.original.status)"
                  variant="soft"
                  color="neutral"
                  size="sm"
                  class="truncate"
                />
              </template>

              <template #priority-cell="{ row }">
                <span
                  v-if="row.original.priority !== 'none'"
                  class="inline-flex items-center gap-1"
                >
                  <UIcon
                    :name="priorityIcon(row.original.priority)"
                    :class="['size-3.5 shrink-0', priorityColor(row.original.priority)]"
                  />
                  <span class="capitalize">{{ row.original.priority }}</span>
                </span>
                <span
                  v-else
                  class="text-dimmed"
                  >—</span
                >
              </template>

              <template #repo-cell="{ row }">
                <UBadge
                  v-if="repoLabelOf(row.original)"
                  :label="repoLabelOf(row.original)"
                  icon="i-lucide-folder-git-2"
                  variant="soft"
                  color="neutral"
                  size="sm"
                  class="max-w-full"
                  :ui="{ label: 'truncate' }"
                />
                <span
                  v-else
                  class="text-dimmed"
                  >—</span
                >
              </template>

              <template #pr-cell="{ row }">
                <UTooltip
                  v-if="row.original.prUrl"
                  :text="row.original.prUrl"
                >
                  <UButton
                    :label="prPillLabel(row.original.prUrl)"
                    icon="i-lucide-git-pull-request"
                    color="primary"
                    variant="soft"
                    size="xs"
                    class="max-w-full"
                    :ui="{ label: 'truncate' }"
                    @click.stop="openPr(row.original.prUrl)"
                  />
                </UTooltip>
                <span
                  v-else
                  class="text-dimmed"
                  >—</span
                >
              </template>

              <template #agent-cell="{ row }">
                <span
                  v-if="agentOf(row.original)"
                  class="block truncate text-muted"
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
                    <UBadge
                      :color="workstreamBadgeColor(kanban.workstreamByTag(dep)?.color)"
                      variant="subtle"
                      leading-icon="i-lucide-link"
                      :label="dep"
                      class="rounded-sm px-1 py-0.5 text-xs"
                    />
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

              <template #actions-cell="{ row }">
                <div class="flex justify-end">
                  <KanbanCardPopover
                    :card="row.original"
                    :actions="actions"
                  />
                </div>
              </template>
            </UTable>
          </div>
        </div>
      </div>
    </UContextMenu>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, h, nextTick, ref, resolveComponent, watch, type VNode } from 'vue'
import { useVirtualizer } from '@tanstack/vue-virtual'
import type { ContextMenuItem, TableColumn, TableRow, DropdownMenuItem } from '@nuxt/ui'
import type { Column, SortingState, ColumnPinningState } from '@tanstack/vue-table'
import type { KanbanCard, KanbanColumn, Workstream } from '@shared/kanban'
import { useKanbanStore, UNASSIGNED_WORKSTREAM } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { workstreamBadgeColor } from '@renderer/utils/workstreamColor'
import {
  kanbanPriorityColor,
  kanbanPriorityIcon,
  prPillLabel,
  resolveWorkspaceRepoLabel
} from '@renderer/utils/kanbanMeta'
import { openExternal } from '@renderer/utils/openExternal'
import KanbanCardPopover from './KanbanCardPopover.vue'
import {
  KANBAN_CARD_MENU,
  preventContextMenuFocusRestore
} from '@renderer/composables/useKanbanCardMenu'
import { useKanbanCardActions } from '@renderer/composables/useKanbanCardActions'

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

const emit = defineEmits<{
  edit: [card: KanbanCard]
  'pin-to-chat': [card: KanbanCard]
  delete: [card: KanbanCard]
}>()

const kanban = useKanbanStore()
const settingsStore = useSettingsStore()
const workspaceStore = useWorkspaceStore()
const { copyWorkstreamStatusSummary } = useKanbanCardActions()
// Provided by KanbanPanel, which also mounts the menu's confirm dialogs.
const actions = inject(KANBAN_CARD_MENU)!

const streamMenuOpen = ref(false)
const streamMenuItems = ref<ContextMenuItem[][]>([])

function onStreamContextCapture(event: MouseEvent): void {
  const target = event.target
  if (!(target instanceof Element)) {
    event.stopPropagation()
    return
  }
  if (!target.closest('tbody [data-slot="tr"]')) event.stopPropagation()
}

function onRowContextMenu(_event: Event, row: TableRow<KanbanCard>): void {
  streamMenuItems.value = actions.buildCardMenuItems(row.original)
  streamMenuOpen.value = true
}

function onStreamMenuOpen(open: boolean): void {
  streamMenuOpen.value = open
  if (!open) streamMenuItems.value = []
}

const UDropdownMenu = resolveComponent('UDropdownMenu')
const UButton = resolveComponent('UButton')

// ── columns ─────────────────────────────────────────────────────────────────
// Each table renders the same column set; cells are filled via the matching
// `#<id>-cell` slots above. The ids double as the `columnVisibility` keys. Every
// column carries a fixed `size` + width class so the stacked tables align as one
// grid (Title is the single flexible column, clamped via truncate). Sortable
// headers (`accessorFn` feeds the sort) open a per-column sort + pin menu.
const STREAM_COLUMN_META: {
  id: string
  label: string
  accessor: (c: KanbanCard) => string | number | undefined
  width: string
  size: number
  naturalSort?: boolean
  sortUndefinedLast?: boolean
}[] = [
  {
    id: 'workstreamId',
    label: 'ID',
    accessor: (c) => c.workstreamId ?? '',
    width: 'w-[88px]',
    size: 88
  },
  {
    id: 'title',
    label: 'Title',
    accessor: (c) => c.title.toLowerCase(),
    width: 'min-w-[180px]',
    size: 220
  },
  {
    id: 'wave',
    label: 'Wave',
    accessor: (c) => c.wave?.trim() || undefined,
    width: 'w-[116px]',
    size: 116,
    naturalSort: true,
    sortUndefinedLast: true
  },
  {
    id: 'status',
    label: 'Status',
    accessor: (c) => statusOrder.value[c.status] ?? Number.MAX_SAFE_INTEGER,
    width: 'w-[120px]',
    size: 120
  },
  {
    id: 'priority',
    label: 'Priority',
    accessor: (c) => PRIORITY_RANK[c.priority] ?? 0,
    width: 'w-[120px]',
    size: 120
  },
  {
    id: 'repo',
    label: 'Repo',
    accessor: (c) => repoLabelOf(c).toLowerCase() || undefined,
    width: 'w-[120px]',
    size: 120,
    sortUndefinedLast: true
  },
  {
    id: 'pr',
    label: 'PR',
    accessor: (c) => (c.prUrl ? prPillLabel(c.prUrl).toLowerCase() : undefined),
    width: 'w-[100px]',
    size: 100,
    naturalSort: true,
    sortUndefinedLast: true
  },
  {
    id: 'agent',
    label: 'Agent',
    accessor: (c) => agentOf(c).toLowerCase(),
    width: 'w-[132px]',
    size: 132
  },
  {
    id: 'deps',
    label: 'Depends on',
    accessor: (c) => (c.workstreamDependsOn ?? []).length,
    width: 'w-[140px]',
    size: 140
  },
  {
    id: 'updated',
    label: 'Updated',
    accessor: (c) => Date.parse(c.updated) || 0,
    width: 'w-[108px]',
    size: 108
  }
]

const tableColumns = computed<TableColumn<KanbanCard>[]>(() => [
  ...STREAM_COLUMN_META.map((c): TableColumn<KanbanCard> => ({
    id: c.id,
    accessorFn: c.accessor,
    enableSorting: true,
    ...(c.sortUndefinedLast ? { sortUndefined: 'last' as const } : {}),
    ...(c.naturalSort
      ? {
          sortingFn: (rowA, rowB, columnId) => {
            const a = String(rowA.getValue(columnId) ?? '')
            const b = String(rowB.getValue(columnId) ?? '')
            return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
          }
        }
      : {}),
    size: c.size,
    header: ({ column }) => columnHeader(column, c.label),
    meta: { class: { th: c.width, td: c.width } }
  })),
  {
    id: 'actions',
    header: '',
    enableSorting: false,
    enableHiding: false,
    size: 52,
    meta: { class: { th: 'w-[52px]', td: 'w-[52px]' } }
  }
])

/** Sortable + pinnable header: a button (showing sort state) opening a menu. */
function columnHeader(column: Column<KanbanCard>, label: string): VNode {
  const sorted = column.getIsSorted() // 'asc' | 'desc' | false
  const pinned = column.getIsPinned() // 'left' | 'right' | false
  const sortIcon =
    sorted === 'asc'
      ? 'i-lucide-arrow-up-narrow-wide'
      : sorted === 'desc'
        ? 'i-lucide-arrow-down-wide-narrow'
        : 'i-lucide-chevrons-up-down'

  const items: DropdownMenuItem[][] = [
    [
      {
        label: 'Sort ascending',
        icon: 'i-lucide-arrow-up-narrow-wide',
        type: 'checkbox',
        checked: sorted === 'asc',
        onSelect: (e: Event) => {
          e.preventDefault()
          column.toggleSorting(false)
        }
      },
      {
        label: 'Sort descending',
        icon: 'i-lucide-arrow-down-wide-narrow',
        type: 'checkbox',
        checked: sorted === 'desc',
        onSelect: (e: Event) => {
          e.preventDefault()
          column.toggleSorting(true)
        }
      },
      {
        label: 'Clear sort',
        icon: 'i-lucide-x',
        disabled: !sorted,
        onSelect: () => column.clearSorting()
      }
    ],
    [
      {
        label: pinned === 'left' ? 'Unpin' : 'Pin left',
        icon: 'i-lucide-arrow-left-to-line',
        onSelect: () => column.pin(pinned === 'left' ? false : 'left')
      },
      {
        label: pinned === 'right' ? 'Unpin' : 'Pin right',
        icon: 'i-lucide-arrow-right-to-line',
        onSelect: () => column.pin(pinned === 'right' ? false : 'right')
      }
    ]
  ]

  return h(
    UDropdownMenu,
    { items, content: { align: 'start' }, ui: { content: 'w-44' } },
    {
      default: () =>
        h(UButton, {
          label,
          icon: sortIcon,
          color: sorted || pinned ? 'primary' : 'neutral',
          variant: 'ghost',
          size: 'xs',
          class: '-mx-2 font-semibold data-[state=open]:bg-elevated',
          'aria-label': `${label} column options`
        })
    }
  )
}

// ── shared view state (sort + pinning + visibility), persisted to settings ────
// One shared state instance drives every stream table so they sort/pin in lockstep
// and read as a single grid. All three persist as W2 prefs and are managed from
// the table itself, not the settings panel.
const storedColumnVisibility = computed<Record<string, boolean>>(
  () => settingsStore.get('workstreams.streamsColumns') ?? {}
)

// Default `repo` hidden on single-root workspaces unless the user explicitly toggled it.
const columnVisibility = computed<Record<string, boolean>>(() => {
  const stored = storedColumnVisibility.value
  if (Object.prototype.hasOwnProperty.call(stored, 'repo')) return stored
  return { ...stored, repo: workspaceStore.isMultiRoot }
})

const sorting = computed<SortingState>({
  get() {
    const s = settingsStore.get('workstreams.streamsSort')
    return s && s.id ? [{ id: s.id, desc: !!s.desc }] : []
  },
  set(value) {
    const first = value[0]
    settingsStore.set('workstreams.streamsSort', first ? { id: first.id, desc: first.desc } : {})
  }
})

const columnPinning = computed<ColumnPinningState>({
  get() {
    const p = settingsStore.get('workstreams.streamsPinning')
    return { left: p?.left ?? [], right: p?.right ?? [] }
  },
  set(value) {
    settingsStore.set('workstreams.streamsPinning', {
      left: value.left ?? [],
      right: value.right ?? []
    })
  }
})

const isPinned = computed(
  () => (columnPinning.value.left?.length ?? 0) + (columnPinning.value.right?.length ?? 0) > 0
)

function resetView(): void {
  sorting.value = []
  columnPinning.value = {}
}

function isColumnVisible(id: string): boolean {
  return columnVisibility.value[id] !== false
}

function setColumnVisible(id: string, visible: boolean): void {
  settingsStore.set('workstreams.streamsColumns', {
    ...storedColumnVisibility.value,
    [id]: visible
  })
}

// Checkbox menu mirrors the board toolbar's Columns menu; kept open on toggle so
// several columns can be flipped in one pass.
const columnMenuItems = computed<DropdownMenuItem[]>(() => [
  { label: 'Table columns', type: 'label' },
  ...STREAM_COLUMN_META.map((c): DropdownMenuItem => ({
    label: c.label,
    type: 'checkbox',
    checked: isColumnVisible(c.id),
    onUpdateChecked: (checked: boolean) => setColumnVisible(c.id, checked),
    onSelect: (e: Event) => e.preventDefault()
  }))
])

// ── grouping ──────────────────────────────────────────────────────────────────
const PRIORITY_RANK: Record<string, number> = {
  none: 0,
  low: 1,
  medium: 2,
  high: 3,
  urgent: 4
}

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
 * when it has cards. Cards are seeded in the board's manual order; an active
 * column sort (shared across tables) overrides this per-table via TanStack.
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

// ── collapse state ──────────────────────────────────────────────────────────
// Streams default to open; we persist the collapsed keys as a W2 pref (managed
// from the stream headers and the collapse-all toolbar button, not the settings
// panel) so collapsed groups survive reloads and project sessions.
const collapsed = computed<Set<string>>(
  () => new Set(settingsStore.get('workstreams.streamsCollapsed') ?? [])
)

function persistCollapsed(next: Set<string>): void {
  settingsStore.set('workstreams.streamsCollapsed', [...next])
}

function isOpen(key: string): boolean {
  return !collapsed.value.has(key)
}

function setOpen(key: string, open: boolean): void {
  const next = new Set(collapsed.value)
  if (open) next.delete(key)
  else next.add(key)
  persistCollapsed(next)
}

const anyOpen = computed(() => groups.value.some((g) => isOpen(g.key)))

function toggleAll(): void {
  persistCollapsed(anyOpen.value ? new Set(groups.value.map((g) => g.key)) : new Set())
}

// ── outer virtualization ──────────────────────────────────────────────────────
// The stream list is windowed over the scroll container: only the collapsibles
// within/near the viewport mount, so switching to this view — or expanding every
// group — never instantiates all 18+ tables (and their per-row popovers) at once.
// Heights are dynamic (a collapsed group is a header; an open one is header +
// capped table), so each rendered row reports its real size back for positioning.
const scrollParent = ref<HTMLElement | null>(null)

const rowVirtualizer = useVirtualizer(
  computed(() => {
    // Referenced so the virtualizer re-initialises once the scroll element mounts.
    void scrollParent.value
    return {
      count: groups.value.length,
      getScrollElement: () => scrollParent.value,
      // First-paint guess only; measureRow feeds back the measured height.
      estimateSize: (index: number) => (isOpen(groups.value[index].key) ? 360 : 44),
      getItemKey: (index: number) => groups.value[index].key,
      overscan: 3
    }
  })
)

const totalSize = computed(() => rowVirtualizer.value.getTotalSize())

const virtualGroups = computed(() =>
  rowVirtualizer.value
    .getVirtualItems()
    .map((vRow) => ({ vRow, group: groups.value[vRow.index] }))
    // Guard against a transient index/length mismatch while `groups` is updating.
    .filter((entry) => entry.group)
)

// A stream opened from elsewhere (chat's workstream rows): scroll it to the top
// once this view and its group exist, then drop the request.
watch(
  [() => kanban.focusedStream, groups, scrollParent],
  ([tag]) => {
    if (!tag || !scrollParent.value) return
    const index = groups.value.findIndex((g) => g.key === tag)
    // Not loaded yet, or a stream that no longer exists (then drop the request).
    if (index < 0) {
      if (kanban.workstreams.length) kanban.focusedStream = null
      return
    }
    kanban.focusedStream = null
    void nextTick(() => rowVirtualizer.value.scrollToIndex(index, { align: 'start' }))
  },
  { immediate: true }
)

/** Report a rendered group's real height back to the virtualizer (dynamic sizing). */
function measureRow(el: unknown): void {
  if (el instanceof HTMLElement) rowVirtualizer.value.measureElement(el)
}

// ── cell helpers ──────────────────────────────────────────────────────────────
const priorityIcon = kanbanPriorityIcon
const priorityColor = kanbanPriorityColor

function statusTitle(status: string): string {
  return props.columns.find((c) => c.id === status)?.title ?? status
}

/** First-class `agent` field, falling back to legacy `card.extra.agent`. */
function agentOf(card: KanbanCard): string {
  if (card.agent) return card.agent
  const agent = card.extra?.agent
  return typeof agent === 'string' ? agent : ''
}

function repoLabelOf(card: KanbanCard): string {
  return resolveWorkspaceRepoLabel(card.repo, workspaceStore.folders)
}

function openPr(url: string): void {
  void openExternal(url)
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
