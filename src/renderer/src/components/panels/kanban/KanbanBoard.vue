<template>
  <div class="relative flex flex-1 min-h-0 overflow-hidden">
    <!-- eslint-disable-next-line kleron-a11y/no-static-element-interactions -- click on the empty board clears the selection; Escape does the same from the keyboard -->
    <div
      ref="boardEl"
      tabindex="0"
      class="flex flex-row items-stretch gap-3 p-3 flex-1 min-h-0 overflow-x-auto overflow-y-hidden focus:outline-none focus-visible:outline-solid focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primary"
      @keydown="onKeydown"
      @click.self="kanban.clearSelection()"
    >
      <KanbanColumn
        v-for="col in columns"
        :key="col.id"
        :column="col"
        :cards="cardsByStatus[col.id] ?? NO_CARDS"
        :card-properties="cardProperties"
        :collapsed="collapsedColumnSet.has(col.id)"
        :group-by="effectiveGroupBy"
        :single-workstream-scoped="singleWorkstreamScoped"
        @edit="emit('edit', $event)"
        @pin-to-chat="emit('pin-to-chat', $event)"
        @delete="emit('delete', $event)"
        @create="(status, title, workstream) => emit('create', status, title, workstream)"
        @hide="emit('hide-column', $event)"
        @toggle-collapse="toggleColumnCollapsed"
      />

      <div
        v-if="!columns.length && hasHiddenColumns"
        class="flex-1 flex flex-col items-center justify-center gap-1 text-center text-muted self-center"
      >
        <UIcon
          name="i-tabler-columns-3"
          class="size-6"
        />
        <p class="type-supporting">All columns hidden — show them from the Columns menu.</p>
      </div>

      <!-- Keyboard moves announce where the card landed (polite: after speech). -->
      <p
        class="sr-only"
        role="status"
      >
        {{ kanban.announcement }}
      </p>
    </div>

    <!-- Floating bulk action bar when 2+ visible cards are selected -->
    <KanbanBulkBar
      :columns="allColumns ?? columns"
      @delete-selected="emit('delete-selected')"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, onMounted, onBeforeUnmount } from 'vue'
import type {
  KanbanBoardGroupBy,
  KanbanCard,
  KanbanColumn as KanbanColumnDef,
  KanbanCardProperties
} from '@shared/kanban'
import type { ShortcutAction } from '@shared/shortcuts'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useShortcuts } from '@renderer/composables/useShortcuts'
import { matchesNuxtShortcut } from '@renderer/utils/shortcutMatch'
import {
  useKanbanCardMoves,
  type KanbanMoveDirection
} from '@renderer/composables/useKanbanCardMoves'
import KanbanColumn from './KanbanColumn.vue'
import KanbanBulkBar from './KanbanBulkBar.vue'

const props = defineProps<{
  columns: KanbanColumnDef[]
  /** Full list of columns (including hidden) for the Bulk Bar's Move To menu. */
  allColumns?: KanbanColumnDef[]
  cards: KanbanCard[]
  cardProperties?: KanbanCardProperties
  boardGroupBy?: KanbanBoardGroupBy
  hasHiddenColumns?: boolean
}>()

const emit = defineEmits<{
  edit: [card: KanbanCard]
  'pin-to-chat': [card: KanbanCard]
  delete: [card: KanbanCard]
  create: [status: string, title: string, workstream?: string]
  'hide-column': [columnId: string]
  'delete-selected': []
}>()

const kanban = useKanbanStore()
const settingsStore = useSettingsStore()
const boardEl = ref<HTMLElement | null>(null)

/** One shared empty list, so an empty column's `cards` prop is stable across filter changes. */
const NO_CARDS: KanbanCard[] = []

const cardsByStatus = computed(() => {
  const map: Record<string, KanbanCard[]> = {}
  for (const card of props.cards) {
    if (!map[card.status]) map[card.status] = []
    map[card.status].push(card)
  }
  return map
})

// Persisted slim vertical-rail collapse (`kanban.collapsedColumns`).
const collapsedColumns = computed<string[]>({
  get: () => (settingsStore.get('kanban.collapsedColumns') as string[]) ?? [],
  set: (next: string[]) => settingsStore.set('kanban.collapsedColumns', next)
})
const collapsedColumnSet = computed(() => new Set(collapsedColumns.value))

function toggleColumnCollapsed(columnId: string): void {
  const current = collapsedColumns.value
  if (current.includes(columnId)) {
    collapsedColumns.value = current.filter((id) => id !== columnId)
  } else {
    collapsedColumns.value = [...current, columnId]
  }
}

const effectiveGroupBy = computed<KanbanBoardGroupBy>(
  () =>
    props.boardGroupBy ?? (settingsStore.get('kanban.boardGroupBy') as KanbanBoardGroupBy) ?? 'none'
)

const BUILT_IN_SCOPES = new Set(['all', 'live', 'triage', 'workstreams'])
const singleWorkstreamScoped = computed(
  () => !BUILT_IN_SCOPES.has(kanban.activeScope) || kanban.boardFilter.workstreams.length === 1
)

function isTextEntry(el: EventTarget | null): boolean {
  const node = el as HTMLElement | null
  return (
    !!node &&
    (node.tagName === 'INPUT' || node.tagName === 'TEXTAREA' || node.isContentEditable === true)
  )
}

const { resolve } = useShortcuts()
const { moveCardBy } = useKanbanCardMoves()

const MOVE_KEYS: [ShortcutAction, KanbanMoveDirection][] = [
  ['kanban.moveCardUp', 'up'],
  ['kanban.moveCardDown', 'down'],
  ['kanban.moveCardLeft', 'left'],
  ['kanban.moveCardRight', 'right']
]

/** The rendered cards of a column, top to bottom. */
function columnCardEls(columnId: string): HTMLElement[] {
  const column = boardEl.value?.querySelector(`[data-column-id="${CSS.escape(columnId)}"]`)
  return Array.from(column?.querySelectorAll<HTMLElement>('[data-kanban-card]') ?? [])
}

/**
 * Plain arrows walk focus between cards: ↑/↓ within the column, ←/→ to the
 * nearest column that has cards, at the same row or its last card.
 */
function focusNeighbour(card: KanbanCard, key: string): boolean {
  const here = columnCardEls(card.status)
  const row = here.findIndex((el) => el.dataset.kanbanCard === card.taskId)
  if (key === 'ArrowUp' || key === 'ArrowDown') {
    const next = here[row + (key === 'ArrowUp' ? -1 : 1)]
    next?.focus()
    return !!next
  }
  const ids = props.columns.map((c) => c.id)
  const step = key === 'ArrowLeft' ? -1 : 1
  for (let i = ids.indexOf(card.status) + step; i >= 0 && i < ids.length; i += step) {
    const els = columnCardEls(ids[i])
    if (els.length) {
      els[Math.min(Math.max(row, 0), els.length - 1)].focus()
      return true
    }
  }
  return false
}

/** Keys on a focused card. Returns true when it handled the key. */
function onCardKeydown(e: KeyboardEvent, card: KanbanCard): boolean {
  for (const [action, direction] of MOVE_KEYS) {
    const key = resolve(action)
    if (key && matchesNuxtShortcut(e, key)) {
      void moveCardBy(card, direction, boardEl.value)
      return true
    }
  }
  const renameKey = resolve('kanban.renameCard')
  if (renameKey && matchesNuxtShortcut(e, renameKey)) {
    kanban.setRenamingCard(card.taskId)
    return true
  }
  const plain = !e.altKey && !e.ctrlKey && !e.metaKey
  if (e.key === 'Enter' && plain && !e.shiftKey) {
    emit('edit', card)
    return true
  }
  if (e.key === ' ' && !e.altKey) {
    const mode = e.metaKey || e.ctrlKey ? 'toggle' : e.shiftKey ? 'range' : 'replace'
    kanban.selectCard(card.taskId, mode)
    return true
  }
  if (plain && !e.shiftKey && e.key.startsWith('Arrow')) return focusNeighbour(card, e.key)
  return false
}

// Board-level keyboard. A focused card takes its own keys first (above). Then
// Enter opens the selected column's add-card input; Delete/Backspace deletes the
// selected cards; Escape clears selection. Ignored while typing in an input.
function onKeydown(e: KeyboardEvent): void {
  if (isTextEntry(e.target)) return
  const taskId = (e.target as HTMLElement).dataset?.kanbanCard
  const card = taskId ? kanban.cardByTaskId(taskId) : undefined
  if (card && onCardKeydown(e, card)) {
    e.preventDefault()
    return
  }
  const onBoard = e.target === boardEl.value || !!card
  if (e.key === 'Enter') {
    if (!onBoard) return
    if (kanban.selectedColumnId && !kanban.addingInColumnId) {
      if (collapsedColumnSet.value.has(kanban.selectedColumnId)) {
        toggleColumnCollapsed(kanban.selectedColumnId)
      }
      kanban.setAddingColumn(kanban.selectedColumnId)
      e.preventDefault()
    }
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    if (onBoard && kanban.hasCardSelection) {
      emit('delete-selected')
      e.preventDefault()
    }
  } else if (e.key === 'Escape' && kanban.hasCardSelection) {
    kanban.clearSelection()
    e.preventDefault()
    e.stopPropagation()
  }
}

watch(
  () => [kanban.selectedColumnId, kanban.selectedCardIds, kanban.addingInColumnId] as const,
  () => {
    if (kanban.addingInColumnId || isTextEntry(document.activeElement)) return
    if (boardEl.value?.contains(document.activeElement)) return
    if (kanban.selectedColumnId || kanban.selectedCardIds.size) {
      boardEl.value?.focus({ preventScroll: true })
    }
  }
)

function scrollColumnIntoView(columnId: string): void {
  const reducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  boardEl.value?.querySelector(`[data-column-id="${columnId}"]`)?.scrollIntoView({
    behavior: reducedMotion ? 'auto' : 'smooth',
    block: 'nearest',
    inline: 'nearest'
  })
}

let _scrollTarget: string | null = null
const resizeObs = new ResizeObserver(() => {
  const id = _scrollTarget
  if (!id) return
  _scrollTarget = null
  scrollColumnIntoView(id)
})

onMounted(() => {
  if (boardEl.value) resizeObs.observe(boardEl.value)
})
onBeforeUnmount(() => resizeObs.disconnect())

function setScrollTarget(columnId: string): void {
  _scrollTarget = columnId
}

defineExpose({ scrollColumnIntoView, setScrollTarget })
</script>
