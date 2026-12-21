<template>
  <!-- Slim vertical rail when collapsed: still accepts card & workstream-group drops. -->
  <div
    v-if="collapsed"
    class="fx-well w-10 shrink-0 max-h-full flex flex-col items-center py-2 px-1 gap-2 rounded-lg transition-colors scroll-m-3"
    :class="
      dropIndex !== null
        ? 'bg-primary/10 ring-2 ring-primary/40'
        : isColumnSelected
          ? 'bg-elevated/60 ring-1 ring-default'
          : 'hover:bg-elevated/50'
    "
    :data-column-id="column.id"
    data-column-collapsed="true"
    @dragover="onRailDragOver($event, totalCount)"
    @dragleave="onColumnDragLeave"
    @drop="onColumnDrop($event, column.id, totalCount)"
  >
    <IconButton
      :label="`Expand ${column.title} column`"
      icon="i-tabler-layout-sidebar-left-expand"
      size="xs"
      variant="ghost"
      color="neutral"
      data-column-expand-btn
      @click.stop="emit('toggle-collapse', column.id)"
    />

    <UIcon
      :name="statusMeta.icon"
      :class="['size-3.5 shrink-0', statusMeta.color]"
      aria-hidden="true"
    />

    <UTooltip
      v-if="column.wipLimit && totalCount >= column.wipLimit"
      :text="`WIP limit: ${column.wipLimit}`"
    >
      <UBadge
        :label="`${totalCount}/${column.wipLimit}`"
        variant="soft"
        color="warning"
        size="sm"
        class="tabular-nums"
      />
    </UTooltip>
    <UBadge
      v-else
      :label="countLabel"
      variant="subtle"
      :color="isColumnSelected ? 'primary' : 'neutral'"
      size="sm"
      class="tabular-nums"
    />

    <button
      type="button"
      class="flex-1 min-h-0 flex items-start justify-center py-1 cursor-pointer bg-transparent border-0 text-muted hover:text-highlighted transition-colors focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primary rounded-sm"
      :aria-label="`Expand ${column.title} column`"
      @click.stop="emit('toggle-collapse', column.id)"
    >
      <span
        class="[writing-mode:vertical-rl] rotate-180 type-section-label truncate select-none max-h-full"
      >
        {{ column.title }}
      </span>
    </button>
  </div>

  <!-- Expanded borderless column -->
  <div
    v-else
    class="flex flex-col flex-1 min-w-66 max-h-full scroll-m-3"
    :data-column-id="column.id"
    data-column-collapsed="false"
  >
    <!-- Borderless column header -->
    <div
      class="group flex items-center gap-1.5 px-1.5 py-1 mb-1 shrink-0 rounded-md transition-colors"
      :class="{ 'bg-primary/5': isColumnSelected }"
    >
      <UIcon
        :name="statusMeta.icon"
        :class="['size-3.5 shrink-0', statusMeta.color]"
        aria-hidden="true"
      />

      <!-- Selecting the column is what Enter-to-add acts on, so the title is a
           real button: Tab reaches it and Enter/Space select it. -->
      <UButton
        variant="link"
        color="neutral"
        size="xs"
        :label="column.title"
        :aria-pressed="isColumnSelected"
        class="type-section-label min-w-0 p-0"
        :class="isColumnSelected ? 'text-primary' : 'text-highlighted'"
        :ui="{ label: 'truncate' }"
        @click.stop="onSelectColumn"
      />

      <UTooltip
        v-if="column.wipLimit && totalCount >= column.wipLimit"
        :text="`WIP limit: ${column.wipLimit}`"
      >
        <UBadge
          :label="`${totalCount}/${column.wipLimit}`"
          variant="soft"
          color="warning"
          size="sm"
          class="tabular-nums"
        />
      </UTooltip>
      <UTooltip
        v-else
        :text="filterActive ? `${columnCards.length} of ${totalCount} shown` : undefined"
      >
        <UBadge
          :label="countLabel"
          variant="subtle"
          :color="isColumnSelected ? 'primary' : 'neutral'"
          size="sm"
          class="tabular-nums"
        />
      </UTooltip>

      <div class="flex items-center gap-0.5 ml-auto shrink-0">
        <!-- Active-only indicators: rendered with v-if so inactive controls never leave empty gaps. -->
        <UDropdownMenu
          v-if="sortActive"
          :items="sortMenuItems"
          :content="{ align: 'end' }"
        >
          <UTooltip text="Edit column sort">
            <UButton
              icon="i-tabler-arrows-up-down"
              size="xs"
              variant="ghost"
              color="primary"
              aria-label="Edit column sort"
              @click.stop
            />
          </UTooltip>
        </UDropdownMenu>

        <UTooltip
          v-if="allSelected"
          text="Clear selection"
        >
          <UButton
            icon="i-tabler-checks"
            size="xs"
            variant="ghost"
            color="primary"
            aria-label="Clear selection"
            @click.stop="kanban.selectAllInColumn(column.id)"
          />
        </UTooltip>

        <!-- Primary right-edge controls: always visible at quiet opacity, flush to the edge. -->
        <IconButton
          label="Add card"
          icon="i-tabler-plus"
          size="xs"
          variant="ghost"
          color="neutral"
          class="opacity-70 transition group-hover:opacity-100 focus-visible:opacity-100"
          data-column-add-btn
          @click.stop="startAdd"
        />

        <UDropdownMenu
          :items="columnMenuItems"
          :content="{ align: 'end' }"
        >
          <UTooltip text="Column actions">
            <UButton
              icon="i-tabler-dots"
              size="xs"
              variant="ghost"
              color="neutral"
              :aria-label="`${column.title} column actions`"
              class="opacity-70 transition group-hover:opacity-100 focus-visible:opacity-100"
              data-column-menu-btn
              @click.stop
            />
          </UTooltip>
        </UDropdownMenu>
      </div>
    </div>

    <!-- Top inline quick-add (triggered via header '+' or Enter on selected column).
         Blur only closes when the input is empty so typed text is never lost unexpectedly. -->
    <div
      v-if="adding"
      class="px-1.5 pb-2 shrink-0"
      data-column-quick-add
    >
      <UInput
        v-model="newCardTitle"
        aria-label="New card title"
        autofocus
        size="sm"
        placeholder="Card title…"
        class="w-full"
        @keydown.enter.prevent="confirmAdd"
        @keydown.escape.stop="cancelAdd"
        @blur="onQuickAddBlur"
      />
      <div class="flex items-center gap-1 mt-1.5">
        <UButton
          size="xs"
          label="Add"
          :disabled="!newCardTitle.trim()"
          @mousedown.prevent="confirmAdd"
        />
        <UButton
          size="xs"
          variant="ghost"
          color="neutral"
          label="Cancel"
          @mousedown.prevent="cancelAdd"
        />
        <UTooltip
          v-if="quickAddWorkstreamMeta"
          :text="quickAddWorkstreamMeta.tooltip"
        >
          <span
            class="ml-auto inline-flex min-w-0 items-center gap-1 type-micro text-muted"
            data-column-quick-add-workstream
          >
            <span
              class="size-1.5 shrink-0 rounded-full"
              :style="workstreamDotStyle(quickAddWorkstreamMeta.color)"
              aria-hidden="true"
            />
            <span class="truncate font-mono">{{ quickAddWorkstreamMeta.tag }}</span>
          </span>
        </UTooltip>
      </div>
    </div>

    <!-- Borderless drop zone -->
    <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events, kleron-a11y/no-static-element-interactions -- mouse shortcut for the header select button; drop zone otherwise -->
    <div
      class="fx-well flex flex-col min-h-0 flex-1 rounded-lg overflow-hidden transition-colors"
      :class="
        dropIndex !== null
          ? 'bg-elevated/35 ring-1 ring-primary/40'
          : isColumnSelected
            ? 'ring-1 ring-default/60'
            : ''
      "
      @click.self="onSelectColumn"
      @dragover="onColumnDragOver"
      @dragleave="onColumnDragLeave"
      @drop="onColumnDrop($event, column.id)"
    >
      <!-- Grouped by workstream inside the column -->
      <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events, kleron-a11y/no-static-element-interactions -- mouse shortcut for the header select button -->
      <div
        v-if="showWorkstreamGroups"
        ref="groupedScrollRef"
        class="flex flex-col gap-2.5 px-2 py-1 min-h-0 flex-1 overflow-y-auto"
        :class="canScrollDown ? SCROLL_FADE_MASK : ''"
        @scroll="updateScrollFade"
        @click.self="onSelectColumn"
      >
        <KanbanColumnWorkstreamGroup
          v-for="entry in groupedEntries"
          :key="entry.group.key"
          :column-id="column.id"
          :group="entry.group"
          :card-properties="cardProperties"
          :collapsed="collapsedGroups.has(entry.group.key)"
          :drop-index="dropIndex"
          :start-index="entry.startIndex"
          @toggle-collapse="toggleGroupCollapse(entry.group.key)"
          @assign-over="onGroupAssignOver"
          @edit="emit('edit', $event)"
          @pin-to-chat="emit('pin-to-chat', $event)"
          @delete="emit('delete', $event)"
        />
        <div
          v-show="dropIndex === columnCards.length"
          class="h-0.5 -my-0.5 rounded-full bg-secondary shrink-0"
        />
      </div>

      <!-- Flat card list -->
      <TransitionGroup
        v-else
        ref="listRef"
        tag="div"
        class="flex flex-col gap-1.5 px-1.5 py-1 min-h-0 flex-1 overflow-y-auto"
        :class="canScrollDown ? SCROLL_FADE_MASK : ''"
        :css="false"
        @before-leave="exit.onBeforeLeave"
        @leave="exit.onLeave"
        @after-leave="onAfterLeave"
        @leave-cancelled="onLeaveCancelled"
        @scroll="updateScrollFade"
        @click.self="onSelectColumn"
      >
        <div
          v-for="(card, idx) in columnCards"
          :key="card.taskId"
          :data-task-id="card.taskId"
          class="shrink-0"
        >
          <div
            v-if="dropIndex === idx"
            class="h-0.5 -my-0.5 rounded-full bg-secondary"
          />
          <KanbanCard
            :card="card"
            :card-properties="cardProperties"
            :hide-workstream="singleWorkstreamScoped"
            @edit="emit('edit', $event)"
            @pin-to-chat="emit('pin-to-chat', $event)"
            @delete="emit('delete', $event)"
          />
        </div>
        <div
          v-show="dropIndex === columnCards.length"
          key="drop-tail"
          class="h-0.5 -my-0.5 rounded-full bg-secondary"
        />
      </TransitionGroup>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick, watch, type ComponentPublicInstance } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import type {
  KanbanBoardGroupBy,
  KanbanCard as KanbanCardType,
  KanbanColumn,
  KanbanCardProperties,
  KanbanColumnSortKey
} from '@shared/kanban'
import IconButton from '@renderer/components/shared/IconButton.vue'
import { useKanbanDnd } from '@renderer/composables/useKanbanDnd'
import {
  UNASSIGNED_WORKSTREAM,
  useKanbanStore,
  type KanbanWorkstreamGroup
} from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { SCROLL_FADE_MASK, useScrollFade } from '@renderer/composables/useScrollFade'
import { useCardExitTransition } from '@renderer/composables/useCardExitTransition'
import { kanbanStatusMeta } from '@renderer/utils/kanbanMeta'
import { workstreamDotStyle } from '@renderer/utils/workstreamColor'
import KanbanCard from './KanbanCard.vue'
import KanbanColumnWorkstreamGroup from './KanbanColumnWorkstreamGroup.vue'

const props = withDefaults(
  defineProps<{
    column: KanbanColumn
    cards: KanbanCardType[]
    cardProperties?: KanbanCardProperties
    collapsed?: boolean
    groupBy?: KanbanBoardGroupBy
    /** True when the board is scoped/filtered to a single workstream. */
    singleWorkstreamScoped?: boolean
  }>(),
  {
    collapsed: false,
    groupBy: 'none',
    singleWorkstreamScoped: false
  }
)

const emit = defineEmits<{
  edit: [card: KanbanCardType]
  'pin-to-chat': [card: KanbanCardType]
  delete: [card: KanbanCardType]
  create: [status: string, title: string, workstream?: string]
  hide: [columnId: string]
  'toggle-collapse': [columnId: string]
}>()

const { dropIndex, onColumnDragOver, onRailDragOver, onColumnDragLeave, onColumnDrop } =
  useKanbanDnd()

const kanban = useKanbanStore()
const settingsStore = useSettingsStore()

const statusMeta = computed(() => kanbanStatusMeta(props.column.id))
const isColumnSelected = computed(() => kanban.selectedColumnId === props.column.id)
const workstreamsEnabled = computed(() => settingsStore.get('workstreams.enabled'))

// Inline "add card" input at the top of the column, store-driven so Enter on a
// selected column opens it too.
const adding = computed(() => kanban.addingInColumnId === props.column.id)
const newCardTitle = ref('')

// Display list: the column's visible cards in its display sort.
const columnCards = computed(() => kanban.sortColumnCards(props.column.id, props.cards))

// In-column workstream grouping: auto-hidden when scoped to a single workstream.
const showWorkstreamGroups = computed(
  () =>
    props.groupBy === 'workstream' &&
    workstreamsEnabled.value &&
    !props.singleWorkstreamScoped &&
    columnCards.value.length > 0
)

// Per-column collapsed workstream groups (independent across columns).
const collapsedGroups = ref<Set<string>>(new Set())
function toggleGroupCollapse(key: string): void {
  const next = new Set(collapsedGroups.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  collapsedGroups.value = next
}

function onGroupAssignOver(active: boolean): void {
  if (active) dropIndex.value = null
}

/** Cluster `columnCards` by workstream in registry order (unassigned last), with global start indices. */
const groupedEntries = computed<Array<{ group: KanbanWorkstreamGroup; startIndex: number }>>(() => {
  if (!showWorkstreamGroups.value) return []
  const wsOrder = new Map(kanban.workstreams.map((w, i) => [w.tag, i]))
  const buckets = new Map<string, KanbanCardType[]>()
  for (const card of columnCards.value) {
    const key = card.workstream ?? UNASSIGNED_WORKSTREAM
    const list = buckets.get(key)
    if (list) list.push(card)
    else buckets.set(key, [card])
  }
  const keys = [...buckets.keys()].sort((a, b) => {
    if (a === UNASSIGNED_WORKSTREAM) return 1
    if (b === UNASSIGNED_WORKSTREAM) return -1
    const oa = wsOrder.get(a) ?? Number.MAX_SAFE_INTEGER
    const ob = wsOrder.get(b) ?? Number.MAX_SAFE_INTEGER
    return oa !== ob ? oa - ob : a.localeCompare(b)
  })
  let offset = 0
  return keys.map((key) => {
    const cards = buckets.get(key) ?? []
    const entry = {
      group: {
        key,
        workstream: key === UNASSIGNED_WORKSTREAM ? null : (kanban.workstreamByTag(key) ?? null),
        cards
      },
      startIndex: offset
    }
    offset += cards.length
    return entry
  })
})

// The board filter narrows `props.cards`; WIP limit and denominator count every card in the column.
const totalCount = computed(() => kanban.cardsByColumn[props.column.id]?.length ?? 0)
const filterActive = computed(() => kanban.boardFilterActive)
const countLabel = computed(() =>
  filterActive.value ? `${columnCards.value.length}/${totalCount.value}` : String(totalCount.value)
)

// ── per-column sort ───────────────────────────────────────────────────────────
const sort = computed(() => kanban.columnSortFor(props.column.id))
const sortActive = computed(() => kanban.isColumnSorted(props.column.id))

const SORT_OPTIONS: { key: KanbanColumnSortKey; label: string; icon: string }[] = [
  { key: 'order', label: 'Manual', icon: 'i-tabler-grip-vertical' },
  { key: 'created', label: 'Date created', icon: 'i-tabler-calendar' },
  { key: 'title', label: 'Name', icon: 'i-tabler-letter-case' },
  { key: 'priority', label: 'Priority', icon: 'i-tabler-flag' }
]

const sortMenuItems = computed<DropdownMenuItem[][]>(() => {
  const s = sort.value
  const keyItems: DropdownMenuItem[] = SORT_OPTIONS.map((o) => ({
    label: o.label,
    icon: o.key === s.key ? 'i-tabler-check' : o.icon,
    onSelect: () => kanban.setColumnSort(props.column.id, { key: o.key, dir: s.dir })
  }))
  const dirItem: DropdownMenuItem = {
    label: s.dir === 'asc' ? 'Ascending' : 'Descending',
    icon: s.dir === 'asc' ? 'i-tabler-sort-ascending' : 'i-tabler-sort-descending',
    disabled: s.key === 'order',
    onSelect: () =>
      kanban.setColumnSort(props.column.id, { key: s.key, dir: s.dir === 'asc' ? 'desc' : 'asc' })
  }
  return [keyItems, [dirItem]]
})

const allSelected = computed(
  () =>
    columnCards.value.length > 0 &&
    columnCards.value.every((c) => kanban.selectedCardIds.has(c.taskId))
)

const columnMenuItems = computed<DropdownMenuItem[][]>(() => {
  const primary: DropdownMenuItem[] = [
    {
      label: sortActive.value ? 'Sort by (active)' : 'Sort by',
      icon: 'i-tabler-arrows-up-down',
      children: sortMenuItems.value
    }
  ]
  if (columnCards.value.length > 0) {
    primary.push({
      label: allSelected.value ? 'Clear selection' : 'Select all',
      icon: 'i-tabler-checks',
      onSelect: () => kanban.selectAllInColumn(props.column.id)
    })
  }
  const layout: DropdownMenuItem[] = [
    {
      label: 'Collapse column',
      icon: 'i-tabler-layout-sidebar-left-collapse',
      onSelect: () => emit('toggle-collapse', props.column.id)
    },
    {
      label: 'Hide column',
      icon: 'i-tabler-eye-off',
      onSelect: () => emit('hide', props.column.id)
    }
  ]
  return [primary, layout]
})

// Scroll fade tracks whichever list container is currently mounted (flat vs grouped).
const listRef = ref<ComponentPublicInstance | null>(null)
const groupedScrollRef = ref<HTMLElement | null>(null)
const scrollEl = ref<HTMLElement | null>(null)
watch(
  [listRef, groupedScrollRef, showWorkstreamGroups],
  () => {
    if (showWorkstreamGroups.value) {
      scrollEl.value = groupedScrollRef.value
    } else {
      const el = listRef.value?.$el
      scrollEl.value = el instanceof HTMLElement ? el : null
    }
  },
  { flush: 'post' }
)
const { canScrollDown, update: updateScrollFade } = useScrollFade(scrollEl)
const exit = useCardExitTransition()

function onAfterLeave(el: Element): void {
  exit.onAfterLeave(el)
  nextTick(updateScrollFade)
}

function onLeaveCancelled(el: Element): void {
  exit.onLeaveCancelled(el)
  nextTick(updateScrollFade)
}

watch(columnCards, () => nextTick(updateScrollFade))

function onSelectColumn(): void {
  kanban.selectColumn(props.column.id)
}

function startAdd(): void {
  newCardTitle.value = ''
  kanban.setAddingColumn(props.column.id)
}

const BUILT_IN_SCOPES = new Set(['all', 'live', 'triage', 'workstreams'])

/**
 * Workstream tag assigned by quick-add:
 * - When the Scope Deck is narrowed to a workstream, always assign to that stream.
 * - Otherwise, only auto-assign when `forceAssignment` is enabled (last-used, else first).
 */
const quickAddTargetWorkstream = computed<{ tag: string; reason: 'scope' | 'forced' } | null>(
  () => {
    if (!workstreamsEnabled.value) return null
    const scope = kanban.activeScope
    if (!BUILT_IN_SCOPES.has(scope) && kanban.workstreamByTag(scope)) {
      return { tag: scope, reason: 'scope' }
    }
    if (!kanban.workstreamConfig.forceAssignment) return null
    const tag = kanban.lastUsedWorkstream ?? kanban.workstreams[0]?.tag
    return tag ? { tag, reason: 'forced' } : null
  }
)

const quickAddWorkstreamMeta = computed(() => {
  const target = quickAddTargetWorkstream.value
  if (!target) return null
  const ws = kanban.workstreamByTag(target.tag)
  const label = ws?.name ? `${target.tag} · ${ws.name}` : target.tag
  const reason = target.reason === 'scope' ? 'active scope' : 'required by workstream settings'
  return {
    tag: target.tag,
    color: ws?.color,
    tooltip: `Will assign to ${label} (${reason})`
  }
})

function confirmAdd(): void {
  const title = newCardTitle.value.trim()
  if (title) emit('create', props.column.id, title, quickAddTargetWorkstream.value?.tag)
  cancelAdd()
}

function onQuickAddBlur(): void {
  // Preserve typed text if focus drifts away; only auto-dismiss an empty input.
  if (!newCardTitle.value.trim()) cancelAdd()
}

function cancelAdd(): void {
  if (kanban.addingInColumnId === props.column.id) kanban.setAddingColumn(null)
  newCardTitle.value = ''
}
</script>
