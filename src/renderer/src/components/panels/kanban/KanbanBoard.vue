<template>
  <div class="kanban-board">
    <KanbanColumn
      v-for="col in columns"
      :key="col.id"
      :column="col"
      :cards="cardsByStatus[col.id] ?? []"
      @edit="emit('edit', $event)"
      @open-file="emit('open-file', $event)"
      @pin-to-chat="emit('pin-to-chat', $event)"
      @delete="emit('delete', $event)"
      @move="(id, from, to, ord) => emit('move', id, from, to, ord)"
      @create="(status, title) => emit('create', status, title)"
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { KanbanCard, KanbanColumn as KanbanColumnDef } from '@shared/kanban'
import KanbanColumn from './KanbanColumn.vue'

const props = defineProps<{
  columns: KanbanColumnDef[]
  cards: KanbanCard[]
}>()

const emit = defineEmits<{
  edit: [card: KanbanCard]
  'open-file': [card: KanbanCard]
  'pin-to-chat': [card: KanbanCard]
  delete: [card: KanbanCard]
  move: [taskId: string, fromStatus: string, toStatus: string, order: number]
  create: [status: string, title: string]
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

<style scoped>
.kanban-board {
  display: flex;
  flex-direction: row;
  gap: 12px;
  padding: 12px;
  overflow-x: auto;
  overflow-y: hidden;
  flex: 1;
  min-height: 0;
  align-items: flex-start;
}
</style>
