<template>
  <div
    ref="boardEl"
    tabindex="0"
    class="flex flex-row items-stretch gap-3 p-3 flex-1 min-h-0 overflow-x-auto overflow-y-hidden outline-none"
    @keydown="onKeydown"
    @click.self="kanban.clearSelection()"
  >
    <KanbanColumn
      v-for="col in columns"
      :key="col.id"
      :column="col"
      :cards="cardsByStatus[col.id] ?? NO_CARDS"
      :density="density"
      @edit="emit('edit', $event)"
      @pin-to-chat="emit('pin-to-chat', $event)"
      @delete="emit('delete', $event)"
      @create="(status, title, workstream) => emit('create', status, title, workstream)"
      @hide="emit('hide-column', $event)"
    />

    <div
      v-if="!columns.length && hasHiddenColumns"
      class="flex-1 flex flex-col items-center justify-center gap-1 text-center text-muted self-center"
    >
      <UIcon
        name="i-lucide-columns-3"
        class="size-6"
      />
      <p class="type-supporting">All columns hidden — show them from the Columns menu.</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, onMounted, onBeforeUnmount } from 'vue'
import type { KanbanCard, KanbanColumn as KanbanColumnDef, KanbanCardDensity } from '@shared/kanban'
import { useKanbanStore } from '@renderer/stores/kanban'
import KanbanColumn from './KanbanColumn.vue'

const props = defineProps<{
  columns: KanbanColumnDef[]
  cards: KanbanCard[]
  density: KanbanCardDensity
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

function isTextEntry(el: EventTarget | null): boolean {
  const node = el as HTMLElement | null
  return (
    !!node &&
    (node.tagName === 'INPUT' || node.tagName === 'TEXTAREA' || node.isContentEditable === true)
  )
}

// Board-level keyboard: Enter opens the selected column's add-card input;
// Delete/Backspace deletes the selected cards; Escape clears selection. Ignored
// while typing in an input (e.g. the add-card field or the filter box).
function onKeydown(e: KeyboardEvent): void {
  if (isTextEntry(e.target)) return
  if (e.key === 'Enter') {
    if (kanban.selectedColumnId && !kanban.addingInColumnId) {
      kanban.setAddingColumn(kanban.selectedColumnId)
      e.preventDefault()
    }
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    if (kanban.hasCardSelection) {
      emit('delete-selected')
      e.preventDefault()
    }
  } else if (e.key === 'Escape') {
    kanban.clearSelection()
    e.preventDefault()
  }
}

// Pull focus to the board when a selection becomes active so the shortcuts
// above fire — but never steal focus from the add-card / filter inputs.
watch(
  () => [kanban.selectedColumnId, kanban.selectedCardIds, kanban.addingInColumnId] as const,
  () => {
    if (kanban.addingInColumnId || isTextEntry(document.activeElement)) return
    if (kanban.selectedColumnId || kanban.selectedCardIds.size) {
      boardEl.value?.focus({ preventScroll: true })
    }
  }
)

function scrollColumnIntoView(columnId: string): void {
  boardEl.value
    ?.querySelector(`[data-column-id="${columnId}"]`)
    ?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' })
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
