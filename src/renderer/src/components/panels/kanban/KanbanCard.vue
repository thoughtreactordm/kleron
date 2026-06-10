<template>
  <div
    class="kanban-card"
    :class="{ 'kanban-card--dragging': dragging }"
    draggable="true"
    @dragstart="onDragStart"
    @dragend="onDragEnd"
    @click.stop="emit('edit', card)"
  >
    <div class="kanban-card__header">
      <span
        v-if="card.priority !== 'none'"
        class="kanban-card__priority"
        :class="priorityClass"
        :title="card.priority"
      />
      <span class="kanban-card__title">{{ card.title }}</span>
      <KanbanCardPopover
        :card="card"
        @edit="emit('edit', card)"
        @open-file="emit('open-file', card)"
        @pin-to-chat="emit('pin-to-chat', card)"
        @delete="emit('delete', card)"
      />
    </div>
    <div
      v-if="card.labels.length"
      class="kanban-card__labels"
    >
      <UBadge
        v-for="label in card.labels"
        :key="label"
        :label="label"
        variant="soft"
        color="neutral"
        size="xs"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import type { KanbanCard } from '@shared/kanban'
import { KANBAN_CARD_MIME } from '@shared/kanban'
import KanbanCardPopover from './KanbanCardPopover.vue'

const props = defineProps<{ card: KanbanCard }>()
const emit = defineEmits<{
  edit: [card: KanbanCard]
  'open-file': [card: KanbanCard]
  'pin-to-chat': [card: KanbanCard]
  delete: [card: KanbanCard]
}>()

const dragging = ref(false)

const priorityClass = computed(() => ({
  'kanban-card__priority--low': props.card.priority === 'low',
  'kanban-card__priority--medium': props.card.priority === 'medium',
  'kanban-card__priority--high': props.card.priority === 'high',
  'kanban-card__priority--urgent': props.card.priority === 'urgent'
}))

function onDragStart(e: DragEvent): void {
  dragging.value = true
  e.dataTransfer?.setData(
    KANBAN_CARD_MIME,
    JSON.stringify({ taskId: props.card.taskId, fromStatus: props.card.status })
  )
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
}

function onDragEnd(): void {
  dragging.value = false
}
</script>

<style scoped>
.kanban-card {
  background: var(--ui-bg-elevated);
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius);
  padding: 8px 10px;
  cursor: pointer;
  transition:
    border-color 0.12s ease,
    box-shadow 0.12s ease;
  user-select: none;
}

.kanban-card:hover {
  border-color: var(--ui-border-accented);
  box-shadow: 0 1px 4px color-mix(in oklab, black 20%, transparent);
}

.kanban-card--dragging {
  opacity: 0.4;
}

.kanban-card__header {
  display: flex;
  align-items: flex-start;
  gap: 6px;
}

.kanban-card__priority {
  flex-shrink: 0;
  margin-top: 4px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--ui-text-muted);
}

.kanban-card__priority--low {
  background: var(--color-green-500);
}

.kanban-card__priority--medium {
  background: var(--color-yellow-500);
}

.kanban-card__priority--high {
  background: var(--color-orange-500);
}

.kanban-card__priority--urgent {
  background: var(--color-red-500);
}

.kanban-card__title {
  flex: 1;
  font-size: 0.8125rem;
  font-weight: 500;
  line-height: 1.4;
  color: var(--ui-text);
  word-break: break-word;
}

.kanban-card__labels {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 6px;
}
</style>
