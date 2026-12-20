<template>
  <div
    class="relative flex flex-1 min-h-0 flex-col overflow-hidden"
    data-kanban-list-view
  >
    <!-- Quiet sub-bar: summary count on the left, grouping & collapse controls on the right -->
    <div
      class="flex items-center justify-between gap-2 border-b border-default bg-elevated/20 px-4 py-1.5 shrink-0"
    >
      <span class="type-micro text-muted tabular-nums">
        {{ cards.length }} {{ cards.length === 1 ? 'card' : 'cards' }}
        <template v-if="groups.length > 0"> · {{ groups.length }} {{ groupNoun }}</template>
      </span>

      <div class="flex items-center gap-1.5">
        <USelectMenu
          v-if="canGroupByWorkstream"
          :model-value="effectiveGroupBy"
          :items="GROUP_BY_ITEMS"
          value-key="value"
          :search-input="false"
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-layers"
          aria-label="Group list by"
          class="w-34"
          data-kanban-list-group-select
          @update:model-value="(v) => emit('update:list-group-by', v as KanbanListGroupBy)"
        />
        <UButton
          v-if="groups.length > 0"
          size="xs"
          variant="ghost"
          color="neutral"
          :icon="anyOpen ? 'i-lucide-chevrons-down-up' : 'i-lucide-chevrons-up-down'"
          :label="anyOpen ? 'Collapse all' : 'Expand all'"
          data-kanban-list-toggle-all
          @click="toggleAll"
        />
      </div>
    </div>

    <!-- Single fluid scroll container with flat virtualization over group headers + card rows.
         One shared UContextMenu serves every row; right-clicking outside a row keeps the app menu. -->
    <UContextMenu
      :items="menuOpen ? menuItems : []"
      :content="{ onCloseAutoFocus: preventContextMenuFocusRestore }"
      @update:open="onMenuOpen"
    >
      <!-- eslint-disable-next-line kleron-a11y/no-static-element-interactions -- click on empty list background clears selection; Escape does the same from the keyboard -->
      <div
        ref="scrollParent"
        tabindex="-1"
        class="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3 py-2 outline-none"
        data-kanban-list-scroll
        @pointerenter="actions.preloadAgents()"
        @contextmenu.capture="onContextCapture"
        @click.self="kanban.clearSelection()"
        @dragleave="onListDragLeave"
        @keydown="onKeydown"
      >
        <!-- Empty states -->
        <div
          v-if="flatItems.length === 0"
          class="mx-auto flex max-w-md flex-col items-center justify-center py-16 text-center"
          data-kanban-list-empty
        >
          <UIcon
            name="i-lucide-list"
            class="size-8 text-muted mb-2.5"
            aria-hidden="true"
          />
          <p class="type-item-title text-highlighted">
            {{ filterEmpty ? 'No matching cards' : 'No cards in this view' }}
          </p>
          <p class="type-supporting text-muted mt-1">
            {{
              filterEmpty
                ? 'Try widening your search or clearing active filters.'
                : 'Cards on the board will appear here grouped cleanly.'
            }}
          </p>
          <UButton
            v-if="filterEmpty && kanban.boardFilterActive"
            size="xs"
            variant="soft"
            color="neutral"
            label="Clear filters"
            class="mt-3"
            @click="kanban.clearBoardFilter()"
          />
        </div>

        <!-- Single virtualized flat stream (zero nested scrollbars) -->
        <div
          v-else
          class="relative w-full"
          :style="{ height: `${totalSize}px` }"
        >
          <div
            v-for="{ vRow, item } in virtualItems"
            :key="item.key"
            :ref="measureRow"
            :data-index="vRow.index"
            class="absolute inset-x-0 top-0"
            :style="{ transform: `translateY(${vRow.start}px)` }"
          >
            <!-- Group header -->
            <div
              v-if="item.kind === 'header'"
              class="flex items-center gap-2 border-b border-default/60 px-2 pb-1.5 rounded-md transition-colors"
              :class="[
                item.groupIndex > 0 ? 'pt-4' : 'pt-1',
                isGroupDropHighlight(item.group.key) && 'bg-primary/10 ring-1 ring-primary/40'
              ]"
              :data-list-group-header="item.group.key"
              :data-drop-over="isGroupDropHighlight(item.group.key) ? 'true' : 'false'"
              @dragover="onHeaderDragOver($event, item.group)"
              @drop="onHeaderDrop($event, item.group)"
            >
              <button
                type="button"
                class="flex min-w-0 flex-1 cursor-pointer select-none items-center gap-2 text-left rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                :aria-expanded="isOpen(item.group.key)"
                :data-list-group-toggle="item.group.key"
                @click="setOpen(item.group.key, !isOpen(item.group.key))"
              >
                <UIcon
                  :name="
                    isOpen(item.group.key) ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'
                  "
                  class="size-3.5 shrink-0 text-muted"
                  aria-hidden="true"
                />

                <!-- Workstream group header -->
                <template v-if="item.group.kind === 'workstream' && item.group.workstream">
                  <span
                    class="size-2 shrink-0 rounded-full ring-1 ring-inset ring-default"
                    :style="workstreamDotStyle(item.group.workstream.color)"
                    aria-hidden="true"
                  />
                  <span class="type-micro shrink-0 font-mono font-semibold text-toned">
                    {{ item.group.workstream.tag }}
                  </span>
                  <span class="type-item-title truncate text-highlighted">
                    {{ item.group.workstream.name }}
                  </span>
                  <UBadge
                    v-if="filterEmpty"
                    :label="String(item.group.cards.length)"
                    variant="soft"
                    color="neutral"
                    size="sm"
                    class="shrink-0 tabular-nums"
                  />
                </template>

                <!-- Unassigned workstream header -->
                <template v-else-if="item.group.kind === 'workstream'">
                  <UIcon
                    name="i-lucide-circle-dashed"
                    class="size-3.5 shrink-0 text-dimmed"
                    aria-hidden="true"
                  />
                  <span class="type-item-title truncate text-muted">Unassigned</span>
                  <UBadge
                    :label="String(item.group.cards.length)"
                    variant="soft"
                    color="neutral"
                    size="sm"
                    class="shrink-0 tabular-nums"
                  />
                </template>

                <!-- Status group header -->
                <template v-else>
                  <UIcon
                    :name="kanbanStatusMeta(item.group.key).icon"
                    :class="['size-3.5 shrink-0', kanbanStatusMeta(item.group.key).color]"
                    aria-hidden="true"
                  />
                  <span class="type-section-label truncate text-highlighted">
                    {{ item.group.title }}
                  </span>
                  <UBadge
                    :label="String(item.group.cards.length)"
                    variant="soft"
                    color="neutral"
                    size="sm"
                    class="shrink-0 tabular-nums"
                  />
                </template>
              </button>

              <!-- Workstream header progress + ticket + drift + copy summary -->
              <div
                v-if="item.group.kind === 'workstream' && item.group.workstream"
                class="flex shrink-0 items-center gap-2"
              >
                <div
                  v-if="item.group.totalCount > 0"
                  class="flex items-center gap-1.5"
                  data-list-group-progress
                >
                  <UProgress
                    :model-value="item.group.doneCount"
                    :max="Math.max(item.group.totalCount, 1)"
                    :color="workstreamBadgeColor(item.group.workstream.color)"
                    size="xs"
                    class="w-16 shrink-0"
                  />
                  <span class="type-micro tabular-nums text-muted">
                    {{ item.group.doneCount }}/{{ item.group.totalCount }}
                  </span>
                </div>

                <UBadge
                  v-if="item.group.workstream.ticket || item.group.workstream.ticketKey"
                  icon="i-lucide-ticket"
                  color="neutral"
                  variant="soft"
                  size="sm"
                  :label="item.group.workstream.ticket?.key ?? item.group.workstream.ticketKey"
                  class="font-mono"
                  data-list-group-ticket
                />

                <UButton
                  v-if="item.group.workstream.ticket?.hasDrift"
                  size="xs"
                  variant="soft"
                  color="warning"
                  icon="i-lucide-git-compare-arrows"
                  label="Ticket updated"
                  data-list-group-drift
                  @click.stop="kanban.openDriftModal(item.group.workstream.tag)"
                />

                <IconButton
                  :label="`Copy status summary for ${item.group.workstream.name}`"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  icon="i-lucide-clipboard-list"
                  data-testid="stream-copy-summary-btn"
                  @click.stop="void copyWorkstreamStatusSummary(item.group.workstream)"
                />
              </div>
            </div>

            <!-- Card row -->
            <div
              v-else-if="item.kind === 'card'"
              class="py-0.5"
              @dragover="onRowDragOver($event, item.groupKey, item.cardIndex)"
              @drop="onRowDrop($event, item.groupKey, item.cardIndex)"
            >
              <div
                v-if="isLineDropAt(item.groupKey, item.cardIndex)"
                class="h-0.5 -my-0.5 rounded-full bg-secondary"
              />
              <KanbanListRow
                :card="item.card"
                :group-by="effectiveGroupBy"
                :status-title="statusTitle(item.card.status)"
                :show-id-column="showIdColumn"
                :show-workstream-column="showWorkstreamColumn"
                :is-active="item.card.taskId === activeTaskId"
                :actions="actions"
                @select="onRowSelect"
                @open="emit('edit', $event)"
              />
              <div
                v-if="
                  item.cardIndex === item.groupSize - 1 &&
                  isLineDropAt(item.groupKey, item.groupSize)
                "
                class="h-0.5 -my-0.5 rounded-full bg-secondary"
              />
            </div>

            <!-- Empty expanded group placeholder -->
            <p
              v-else
              class="type-micro px-8 py-2 text-dimmed rounded-md transition-colors"
              :class="
                isGroupDropHighlight(item.group.key) && 'bg-primary/10 ring-1 ring-primary/40'
              "
              :data-list-group-empty="item.group.key"
              @dragover="onEmptyDragOver($event, item.group)"
              @drop="onEmptyDrop($event, item.group)"
            >
              No cards in this {{ effectiveGroupBy === 'workstream' ? 'stream' : 'column' }}
            </p>
          </div>
        </div>

        <!-- Polite live region for keyboard announcements -->
        <p
          class="sr-only"
          role="status"
        >
          {{ kanban.announcement }}
        </p>
      </div>
    </UContextMenu>

    <!-- Floating bulk action bar when 2+ visible cards are selected -->
    <KanbanBulkBar
      :columns="columns"
      @delete-selected="emit('delete-selected')"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, inject, nextTick, ref, watch } from 'vue'
import {
  useVirtualizer,
  observeElementRect,
  type Rect,
  type Virtualizer
} from '@tanstack/vue-virtual'
import type { ContextMenuItem } from '@nuxt/ui'
import {
  DONE_STATUS,
  KANBAN_CARD_MIME,
  type KanbanCard,
  type KanbanColumn,
  type KanbanListGroupBy,
  type Workstream
} from '@shared/kanban'
import { UNASSIGNED_WORKSTREAM, useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import {
  KANBAN_CARD_MENU,
  preventContextMenuFocusRestore
} from '@renderer/composables/useKanbanCardMenu'
import { useKanbanCardActions } from '@renderer/composables/useKanbanCardActions'
import { useKanbanDnd } from '@renderer/composables/useKanbanDnd'
import { useShortcuts } from '@renderer/composables/useShortcuts'
import { matchesNuxtShortcut } from '@renderer/utils/shortcutMatch'
import { kanbanStatusMeta } from '@renderer/utils/kanbanMeta'
import { workstreamBadgeColor, workstreamDotStyle } from '@renderer/utils/workstreamColor'
import IconButton from '@renderer/components/shared/IconButton.vue'
import KanbanListRow from './KanbanListRow.vue'
import KanbanBulkBar from './KanbanBulkBar.vue'

const GROUP_BY_ITEMS: Array<{ label: string; value: KanbanListGroupBy }> = [
  { label: 'By status', value: 'status' },
  { label: 'By workstream', value: 'workstream' }
]

const props = withDefaults(
  defineProps<{
    workstreams: Workstream[]
    cards: KanbanCard[]
    columns: KanbanColumn[]
    listGroupBy?: KanbanListGroupBy
    workstreamsEnabled?: boolean
    filterEmpty?: boolean
    activeTaskId?: string | null
  }>(),
  {
    listGroupBy: 'status',
    workstreamsEnabled: false,
    filterEmpty: false,
    activeTaskId: null
  }
)

const emit = defineEmits<{
  'update:list-group-by': [value: KanbanListGroupBy]
  edit: [card: KanbanCard]
  'pin-to-chat': [card: KanbanCard]
  delete: [card: KanbanCard]
  'delete-selected': []
}>()

const kanban = useKanbanStore()
const settingsStore = useSettingsStore()
const { copyWorkstreamStatusSummary } = useKanbanCardActions()
const { activeDrag, readDragPayload, hasUnassignedCardsInDrag, onDropToWorkstream, onDrop } =
  useKanbanDnd()
const { resolve: resolveShortcut } = useShortcuts()
const actions = inject(KANBAN_CARD_MENU)!

const BUILT_IN_SCOPES = new Set(['all', 'live', 'triage', 'workstreams'])
const singleWorkstreamScoped = computed(
  () => !BUILT_IN_SCOPES.has(kanban.activeScope) || kanban.boardFilter.workstreams.length === 1
)

const canGroupByWorkstream = computed(
  () => props.workstreamsEnabled && !singleWorkstreamScoped.value
)

const effectiveGroupBy = computed<KanbanListGroupBy>(() =>
  canGroupByWorkstream.value ? props.listGroupBy : 'status'
)

const showIdColumn = computed(
  () => props.workstreamsEnabled || props.cards.some((c) => Boolean(c.workstreamId))
)
const showWorkstreamColumn = computed(
  () => props.workstreamsEnabled && !singleWorkstreamScoped.value
)

const statusOrder = computed<Record<string, number>>(() => {
  const map: Record<string, number> = {}
  props.columns.forEach((c, i) => (map[c.id] = i))
  return map
})

const statusTitleMap = computed(() => new Map(props.columns.map((c) => [c.id, c.title])))
function statusTitle(status: string): string {
  return statusTitleMap.value.get(status) ?? status
}

function compareCards(a: KanbanCard, b: KanbanCard): number {
  const sa = statusOrder.value[a.status] ?? Number.MAX_SAFE_INTEGER
  const sb = statusOrder.value[b.status] ?? Number.MAX_SAFE_INTEGER
  if (sa !== sb) return sa - sb
  if (a.order !== b.order) return a.order - b.order
  return a.created.localeCompare(b.created)
}

interface ListGroup {
  key: string
  kind: KanbanListGroupBy
  title: string
  workstream: Workstream | null
  cards: KanbanCard[]
  doneCount: number
  totalCount: number
}

const groups = computed<ListGroup[]>(() => {
  if (effectiveGroupBy.value === 'workstream') {
    const byTag = new Map<string, KanbanCard[]>()
    for (const w of props.workstreams) byTag.set(w.tag, [])
    const unassigned: KanbanCard[] = []

    for (const card of props.cards) {
      const bucket = card.workstream ? byTag.get(card.workstream) : undefined
      if (bucket) bucket.push(card)
      else unassigned.push(card)
    }

    const result: ListGroup[] = []
    for (const w of props.workstreams) {
      const streamCards = [...(byTag.get(w.tag) ?? [])].sort(compareCards)
      // Auto-hide empty workstreams while filtered so matches stay focused.
      if (props.filterEmpty && streamCards.length === 0) continue
      const allStreamCards = kanban.cardsByWorkstream[w.tag] ?? streamCards
      let doneCount = 0
      for (const c of allStreamCards) {
        if (c.status === DONE_STATUS) doneCount++
      }
      result.push({
        key: w.tag,
        kind: 'workstream',
        title: w.name,
        workstream: w,
        cards: streamCards,
        doneCount,
        totalCount: allStreamCards.length
      })
    }

    if (unassigned.length > 0) {
      result.push({
        key: UNASSIGNED_WORKSTREAM,
        kind: 'workstream',
        title: 'Unassigned',
        workstream: null,
        cards: [...unassigned].sort(compareCards),
        doneCount: 0,
        totalCount: unassigned.length
      })
    }
    return result
  }

  // Group by Status
  const byStatus = new Map<string, KanbanCard[]>()
  for (const col of props.columns) byStatus.set(col.id, [])
  for (const card of props.cards) {
    const bucket = byStatus.get(card.status)
    if (bucket) bucket.push(card)
    else byStatus.set(card.status, [card])
  }

  const result: ListGroup[] = []
  for (const col of props.columns) {
    const colCards = [...(byStatus.get(col.id) ?? [])].sort(compareCards)
    if (props.filterEmpty && colCards.length === 0) continue
    result.push({
      key: col.id,
      kind: 'status',
      title: col.title,
      workstream: null,
      cards: colCards,
      doneCount: 0,
      totalCount: colCards.length
    })
  }
  return result
})

const groupNoun = computed(() => {
  const n = groups.value.length
  if (effectiveGroupBy.value === 'workstream') return n === 1 ? 'stream' : 'streams'
  return n === 1 ? 'group' : 'groups'
})

// ── Collapse state ───────────────────────────────────────────────────────────
// Workstream collapses persist in `workstreams.streamsCollapsed` so chat widget
// jumps (`openWorkstream`) and sessions preserve which streams are open.
const collapsedStreams = computed<Set<string>>(
  () => new Set(settingsStore.get('workstreams.streamsCollapsed') ?? [])
)
const collapsedStatuses = ref<Set<string>>(new Set())

function isOpen(key: string): boolean {
  return effectiveGroupBy.value === 'workstream'
    ? !collapsedStreams.value.has(key)
    : !collapsedStatuses.value.has(key)
}

function setOpen(key: string, open: boolean): void {
  if (effectiveGroupBy.value === 'workstream') {
    const next = new Set(collapsedStreams.value)
    if (open) next.delete(key)
    else next.add(key)
    void settingsStore.set('workstreams.streamsCollapsed', [...next])
    return
  }
  const next = new Set(collapsedStatuses.value)
  if (open) next.delete(key)
  else next.add(key)
  collapsedStatuses.value = next
}

const anyOpen = computed(() => groups.value.some((g) => isOpen(g.key)))

function toggleAll(): void {
  const keys = anyOpen.value ? groups.value.map((g) => g.key) : []
  if (effectiveGroupBy.value === 'workstream') {
    void settingsStore.set('workstreams.streamsCollapsed', keys)
  } else {
    collapsedStatuses.value = new Set(keys)
  }
}

// ── Flat virtualized stream ──────────────────────────────────────────────────
type FlatListItem =
  | { kind: 'header'; key: string; group: ListGroup; groupIndex: number }
  | {
      kind: 'card'
      key: string
      card: KanbanCard
      groupKey: string
      cardIndex: number
      groupSize: number
    }
  | { kind: 'empty'; key: string; group: ListGroup }

const flatItems = computed<FlatListItem[]>(() => {
  const out: FlatListItem[] = []
  groups.value.forEach((group, groupIndex) => {
    out.push({ kind: 'header', key: `hdr:${group.key}`, group, groupIndex })
    if (!isOpen(group.key)) return
    if (group.cards.length === 0) {
      out.push({ kind: 'empty', key: `empty:${group.key}`, group })
      return
    }
    const groupSize = group.cards.length
    group.cards.forEach((card, cardIndex) => {
      out.push({
        kind: 'card',
        key: `card:${card.taskId}`,
        card,
        groupKey: group.key,
        cardIndex,
        groupSize
      })
    })
  })
  return out
})

// ── Drag-and-drop (status moves/reorders + unassigned → workstream) ─────────
interface ListDropTarget {
  groupKey: string
  index: number
  mode: 'group' | 'line'
}
const listDropTarget = ref<ListDropTarget | null>(null)

watch(activeDrag, (drag) => {
  if (!drag) listDropTarget.value = null
})

function isGroupDropHighlight(groupKey: string): boolean {
  return listDropTarget.value?.mode === 'group' && listDropTarget.value.groupKey === groupKey
}

function isLineDropAt(groupKey: string, index: number): boolean {
  return (
    listDropTarget.value?.mode === 'line' &&
    listDropTarget.value.groupKey === groupKey &&
    listDropTarget.value.index === index
  )
}

function canDropOnWorkstream(groupKey: string): boolean {
  return (
    effectiveGroupBy.value === 'workstream' &&
    groupKey !== UNASSIGNED_WORKSTREAM &&
    hasUnassignedCardsInDrag()
  )
}

function onListDragLeave(e: DragEvent): void {
  const related = e.relatedTarget as Node | null
  if (!related || !(e.currentTarget as HTMLElement).contains(related)) {
    listDropTarget.value = null
  }
}

function onHeaderDragOver(e: DragEvent, group: ListGroup): void {
  if (!e.dataTransfer?.types.includes(KANBAN_CARD_MIME)) return
  if (effectiveGroupBy.value === 'status') {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    listDropTarget.value = {
      groupKey: group.key,
      index: isOpen(group.key) ? 0 : group.cards.length,
      mode: 'group'
    }
    return
  }
  if (canDropOnWorkstream(group.key)) {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    listDropTarget.value = { groupKey: group.key, index: 0, mode: 'group' }
  }
}

function onHeaderDrop(e: DragEvent, group: ListGroup): void {
  if (!e.dataTransfer?.types.includes(KANBAN_CARD_MIME)) return
  const payload = readDragPayload(e)
  if (!payload) return
  if (effectiveGroupBy.value === 'status') {
    e.preventDefault()
    const targetIndex = isOpen(group.key) ? 0 : group.cards.length
    listDropTarget.value = null
    activeDrag.value = payload
    void onDrop(group.key, targetIndex)
    return
  }
  if (group.workstream && hasUnassignedCardsInDrag(payload)) {
    e.preventDefault()
    listDropTarget.value = null
    void onDropToWorkstream(group.workstream.tag, { payload })
  }
}

function onRowDragOver(e: DragEvent, groupKey: string, cardIndex: number): void {
  if (!e.dataTransfer?.types.includes(KANBAN_CARD_MIME)) return
  if (effectiveGroupBy.value === 'status') {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const after = rect.height > 0 && e.clientY >= rect.top + rect.height / 2
    listDropTarget.value = {
      groupKey,
      index: after ? cardIndex + 1 : cardIndex,
      mode: 'line'
    }
    return
  }
  if (canDropOnWorkstream(groupKey)) {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    listDropTarget.value = { groupKey, index: 0, mode: 'group' }
  }
}

function onRowDrop(e: DragEvent, groupKey: string, cardIndex: number): void {
  if (!e.dataTransfer?.types.includes(KANBAN_CARD_MIME)) return
  const payload = readDragPayload(e)
  if (!payload) return
  if (effectiveGroupBy.value === 'status') {
    e.preventDefault()
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const after = rect.height > 0 && e.clientY >= rect.top + rect.height / 2
    const targetIndex =
      listDropTarget.value?.mode === 'line' && listDropTarget.value.groupKey === groupKey
        ? listDropTarget.value.index
        : after
          ? cardIndex + 1
          : cardIndex
    listDropTarget.value = null
    activeDrag.value = payload
    void onDrop(groupKey, targetIndex)
    return
  }
  if (groupKey !== UNASSIGNED_WORKSTREAM && hasUnassignedCardsInDrag(payload)) {
    e.preventDefault()
    listDropTarget.value = null
    void onDropToWorkstream(groupKey, { payload })
  }
}

function onEmptyDragOver(e: DragEvent, group: ListGroup): void {
  if (!e.dataTransfer?.types.includes(KANBAN_CARD_MIME)) return
  if (effectiveGroupBy.value === 'status') {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    listDropTarget.value = { groupKey: group.key, index: 0, mode: 'group' }
    return
  }
  if (canDropOnWorkstream(group.key)) {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    listDropTarget.value = { groupKey: group.key, index: 0, mode: 'group' }
  }
}

function onEmptyDrop(e: DragEvent, group: ListGroup): void {
  if (!e.dataTransfer?.types.includes(KANBAN_CARD_MIME)) return
  const payload = readDragPayload(e)
  if (!payload) return
  if (effectiveGroupBy.value === 'status') {
    e.preventDefault()
    listDropTarget.value = null
    activeDrag.value = payload
    void onDrop(group.key, 0)
    return
  }
  if (group.workstream && hasUnassignedCardsInDrag(payload)) {
    e.preventDefault()
    listDropTarget.value = null
    void onDropToWorkstream(group.workstream.tag, { payload })
  }
}

/** Flat ordered card IDs for Shift+Click range selection and arrow navigation. */
const orderedCardIds = computed<string[]>(() =>
  flatItems.value.filter((i) => i.kind === 'card').map((i) => i.card.taskId)
)

const scrollParent = ref<HTMLElement | null>(null)
const INITIAL_VIEWPORT = { width: 960, height: 720 }

const rowVirtualizer = useVirtualizer(
  computed(() => {
    void scrollParent.value
    return {
      count: flatItems.value.length,
      getScrollElement: () => scrollParent.value,
      initialRect: INITIAL_VIEWPORT,
      // In headless test DOMs (jsdom/happy-dom) ResizeObserver reports 0x0; keep
      // the initial viewport fallback when the host has not been laid out yet.
      observeElementRect: (instance: Virtualizer<HTMLElement, Element>, cb: (rect: Rect) => void) =>
        observeElementRect(instance, (rect) => {
          cb(rect.height > 0 ? rect : INITIAL_VIEWPORT)
        }),
      estimateSize: (index: number) => {
        const item = flatItems.value[index]
        if (!item) return 40
        if (item.kind === 'header') return item.groupIndex > 0 ? 48 : 36
        if (item.kind === 'empty') return 32
        return 42
      },
      getItemKey: (index: number) => flatItems.value[index]?.key ?? index,
      overscan: 10
    }
  })
)

const totalSize = computed(() => rowVirtualizer.value.getTotalSize())

const virtualItems = computed(() =>
  rowVirtualizer.value
    .getVirtualItems()
    .map((vRow) => ({ vRow, item: flatItems.value[vRow.index] }))
    .filter((entry): entry is { vRow: (typeof entry)['vRow']; item: FlatListItem } =>
      Boolean(entry.item)
    )
)

function measureRow(el: unknown): void {
  if (el instanceof HTMLElement) rowVirtualizer.value.measureElement(el)
}

// ── Jump to stream from chat widgets (`kanban.focusedStream`) ────────────────
watch(
  [() => kanban.focusedStream, flatItems, effectiveGroupBy, scrollParent],
  ([tag]) => {
    if (!tag || !scrollParent.value) return
    if (effectiveGroupBy.value !== 'workstream') {
      if (canGroupByWorkstream.value) {
        emit('update:list-group-by', 'workstream')
        return
      }
      kanban.focusedStream = null
      return
    }
    const headerIdx = flatItems.value.findIndex(
      (item) => item.kind === 'header' && item.group.key === tag
    )
    if (headerIdx < 0) {
      if (kanban.workstreams.length > 0) kanban.focusedStream = null
      return
    }
    if (!isOpen(tag)) setOpen(tag, true)
    kanban.focusedStream = null
    void nextTick(() => {
      const idx = flatItems.value.findIndex(
        (item) => item.kind === 'header' && item.group.key === tag
      )
      if (idx >= 0) rowVirtualizer.value.scrollToIndex(idx, { align: 'start' })
    })
  },
  { immediate: true }
)

// ── Selection & context menu ─────────────────────────────────────────────────
function onRowSelect(card: KanbanCard, mode: 'replace' | 'toggle' | 'range'): void {
  kanban.selectCard(card.taskId, mode, orderedCardIds.value)
}

const menuOpen = ref(false)
const menuItems = ref<ContextMenuItem[][]>([])

function onContextCapture(event: MouseEvent): void {
  const target = event.target
  if (!(target instanceof Element)) {
    event.stopPropagation()
    return
  }
  const rowEl = target.closest<HTMLElement>('[data-kanban-list-row]')
  const taskId = rowEl?.dataset.kanbanListRow
  const card = taskId ? kanban.cardByTaskId(taskId) : undefined
  if (!card) {
    event.stopPropagation()
    return
  }
  menuItems.value = actions.buildCardMenuItems(card)
  menuOpen.value = true
}

function onMenuOpen(open: boolean): void {
  menuOpen.value = open
  if (!open) menuItems.value = []
}

// ── Keyboard accessibility ───────────────────────────────────────────────────
function isTextEntry(el: EventTarget | null): boolean {
  const node = el as HTMLElement | null
  return (
    !!node &&
    (node.tagName === 'INPUT' || node.tagName === 'TEXTAREA' || node.isContentEditable === true)
  )
}

function focusRowByTaskId(taskId: string): void {
  const flatIdx = flatItems.value.findIndex(
    (item) => item.kind === 'card' && item.card.taskId === taskId
  )
  if (flatIdx >= 0) {
    rowVirtualizer.value.scrollToIndex(flatIdx, { align: 'auto' })
  }
  void nextTick(() => {
    const el = scrollParent.value?.querySelector<HTMLElement>(
      `[data-kanban-list-row="${CSS.escape(taskId)}"]`
    )
    el?.focus()
  })
}

function onKeydown(e: KeyboardEvent): void {
  if (isTextEntry(e.target)) return
  const rowEl = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-kanban-list-row]')
  const taskId = rowEl?.dataset.kanbanListRow
  const card = taskId ? kanban.cardByTaskId(taskId) : undefined

  if (card) {
    const renameKey = resolveShortcut('kanban.renameCard')
    if (renameKey && matchesNuxtShortcut(e, renameKey)) {
      e.preventDefault()
      kanban.setRenamingCard(card.taskId)
      return
    }

    const plain = !e.altKey && !e.ctrlKey && !e.metaKey
    if (e.key === 'Enter' && plain && !e.shiftKey) {
      e.preventDefault()
      kanban.selectCard(card.taskId, 'replace', orderedCardIds.value)
      emit('edit', card)
      return
    }

    if (e.key === ' ' && !e.altKey) {
      e.preventDefault()
      const mode = e.metaKey || e.ctrlKey ? 'toggle' : e.shiftKey ? 'range' : 'replace'
      kanban.selectCard(card.taskId, mode, orderedCardIds.value)
      return
    }

    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && plain && !e.shiftKey) {
      const ids = orderedCardIds.value
      const idx = ids.indexOf(card.taskId)
      const nextId = idx >= 0 ? ids[idx + (e.key === 'ArrowDown' ? 1 : -1)] : undefined
      if (nextId) {
        e.preventDefault()
        focusRowByTaskId(nextId)
      }
      return
    }
  }

  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (kanban.hasCardSelection) {
      e.preventDefault()
      emit('delete-selected')
    }
  } else if (e.key === 'Escape' && kanban.hasCardSelection) {
    e.preventDefault()
    e.stopPropagation()
    kanban.clearSelection()
  }
}
</script>
