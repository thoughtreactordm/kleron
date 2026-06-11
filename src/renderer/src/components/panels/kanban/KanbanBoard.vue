<template>
  <div class="flex flex-row items-start gap-3 p-3 flex-1 min-h-0 overflow-x-auto overflow-y-hidden">
    <KanbanColumn
      v-for="col in columns"
      :key="col.id"
      :column="col"
      :cards="cardsByStatus[col.id] ?? []"
      :density="density"
      @edit="emit('edit', $event)"
      @open-file="emit('open-file', $event)"
      @pin-to-chat="emit('pin-to-chat', $event)"
      @delete="emit('delete', $event)"
      @move="(id, from, to, ord) => emit('move', id, from, to, ord)"
      @create="(status, title) => emit('create', status, title)"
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
import { computed } from 'vue'
import type { KanbanCard, KanbanColumn as KanbanColumnDef, KanbanCardDensity } from '@shared/kanban'
import KanbanColumn from './KanbanColumn.vue'

const props = defineProps<{
  columns: KanbanColumnDef[]
  cards: KanbanCard[]
  density: KanbanCardDensity
  hasHiddenColumns?: boolean
}>()

const emit = defineEmits<{
  edit: [card: KanbanCard]
  'open-file': [card: KanbanCard]
  'pin-to-chat': [card: KanbanCard]
  delete: [card: KanbanCard]
  move: [taskId: string, fromStatus: string, toStatus: string, order: number]
  create: [status: string, title: string]
  'hide-column': [columnId: string]
}>()

const cardsByStatus = computed(() => {
  const map: Record<string, KanbanCard[]> = {}
  for (const card of props.cards) {
    if (!map[card.status]) map[card.status] = []
    map[card.status].push(card)
  }
  return map
})
</script>
