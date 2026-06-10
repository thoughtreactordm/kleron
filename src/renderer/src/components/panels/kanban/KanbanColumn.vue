<template>
  <div
    class="kanban-column"
    :class="{ 'kanban-column--collapsed': collapsed }"
  >
    <div class="kanban-column__header">
      <button
        class="kanban-column__collapse-btn"
        :title="collapsed ? 'Expand column' : 'Collapse column'"
        @click="collapsed = !collapsed"
      >
        <UIcon
          :name="collapsed ? 'i-lucide-chevron-right' : 'i-lucide-chevron-down'"
          class="size-3.5 text-muted"
        />
      </button>
      <span class="kanban-column__title">{{ column.title }}</span>
      <span class="kanban-column__count">{{ columnCards.length }}</span>
      <span
        v-if="column.wipLimit && columnCards.length >= column.wipLimit"
        class="kanban-column__wip"
        :title="`WIP limit: ${column.wipLimit}`"
      >
        {{ columnCards.length }}/{{ column.wipLimit }}
      </span>
    </div>

    <div
      v-if="!collapsed"
      class="kanban-column__body"
      @dragover.prevent="onDragOver"
      @dragleave="onDragLeave"
      @drop="onDrop"
    >
      <template
        v-for="(card, idx) in columnCards"
        :key="card.taskId"
      >
        <div
          v-if="dropIndex === idx"
          class="kanban-column__drop-indicator"
        />
        <KanbanCard
          :card="card"
          @edit="emit('edit', $event)"
          @open-file="emit('open-file', $event)"
          @pin-to-chat="emit('pin-to-chat', $event)"
          @delete="emit('delete', $event)"
        />
      </template>
      <div
        v-if="dropIndex === columnCards.length"
        class="kanban-column__drop-indicator"
      />

      <div
        v-if="!addingCard"
        class="kanban-column__add-btn"
        @click="startAdd"
      >
        <UIcon
          name="i-lucide-plus"
          class="size-3.5"
        />
        <span>Add card</span>
      </div>
      <div
        v-else
        class="kanban-column__inline-add"
      >
        <UInput
          ref="addInputRef"
          v-model="newCardTitle"
          size="sm"
          placeholder="Card title…"
          class="w-full"
          @keydown.enter.prevent="confirmAdd"
          @keydown.escape="cancelAdd"
          @blur="cancelAdd"
        />
        <div class="flex gap-1 mt-1">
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
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick } from 'vue'
import type { KanbanCard as KanbanCardType, KanbanColumn } from '@shared/kanban'
import { KANBAN_CARD_MIME } from '@shared/kanban'
import type { KanbanCardDragPayload } from '@shared/kanban'
import KanbanCard from './KanbanCard.vue'

const props = defineProps<{
  column: KanbanColumn
  cards: KanbanCardType[]
}>()

const emit = defineEmits<{
  edit: [card: KanbanCardType]
  'open-file': [card: KanbanCardType]
  'pin-to-chat': [card: KanbanCardType]
  delete: [card: KanbanCardType]
  move: [taskId: string, fromStatus: string, toStatus: string, order: number]
  create: [status: string, title: string]
}>()

const collapsed = ref(false)
const dropIndex = ref<number | null>(null)
const addingCard = ref(false)
const newCardTitle = ref('')
const addInputRef = ref<HTMLElement | null>(null)

const columnCards = computed(() => [...props.cards].sort((a, b) => a.order - b.order))

function onDragOver(e: DragEvent): void {
  if (!e.dataTransfer?.types.includes(KANBAN_CARD_MIME)) return
  e.dataTransfer.dropEffect = 'move'
  dropIndex.value = calcDropIndex(e)
}

function onDragLeave(e: DragEvent): void {
  const rel = e.relatedTarget as HTMLElement | null
  if (!rel || !(e.currentTarget as HTMLElement).contains(rel)) {
    dropIndex.value = null
  }
}

function onDrop(e: DragEvent): void {
  e.preventDefault()
  const raw = e.dataTransfer?.getData(KANBAN_CARD_MIME)
  dropIndex.value = null
  if (!raw) return
  let payload: KanbanCardDragPayload
  try {
    payload = JSON.parse(raw) as KanbanCardDragPayload
  } catch {
    return
  }
  const idx = calcDropIndex(e)
  emit('move', payload.taskId, payload.fromStatus, props.column.id, idx)
}

function calcDropIndex(e: DragEvent): number {
  const body = e.currentTarget as HTMLElement
  const cardEls = Array.from(body.querySelectorAll<HTMLElement>('.kanban-card'))
  if (!cardEls.length) return 0
  for (let i = 0; i < cardEls.length; i++) {
    const rect = cardEls[i].getBoundingClientRect()
    if (e.clientY < rect.top + rect.height / 2) return i
  }
  return cardEls.length
}

function startAdd(): void {
  addingCard.value = true
  newCardTitle.value = ''
  nextTick(() => (addInputRef.value as HTMLInputElement | null)?.focus())
}

function confirmAdd(): void {
  const title = newCardTitle.value.trim()
  if (title) emit('create', props.column.id, title)
  cancelAdd()
}

function cancelAdd(): void {
  addingCard.value = false
  newCardTitle.value = ''
}
</script>

<style scoped>
.kanban-column {
  display: flex;
  flex-direction: column;
  width: 240px;
  flex-shrink: 0;
  background: var(--ui-bg-muted);
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius);
  overflow: hidden;
}

.kanban-column__header {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--ui-border);
  background: color-mix(in oklab, var(--ui-bg) 60%, transparent);
}

.kanban-column__collapse-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 2px;
  border-radius: 3px;
  background: transparent;
  border: none;
  cursor: pointer;
  color: var(--ui-text-muted);
}

.kanban-column__collapse-btn:hover {
  background: var(--ui-bg-elevated);
  color: var(--ui-text);
}

.kanban-column__title {
  flex: 1;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--ui-text-highlighted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.kanban-column__count {
  font-size: 0.7rem;
  color: var(--ui-text-muted);
  background: var(--ui-bg-elevated);
  border-radius: 9999px;
  padding: 0 6px;
  min-width: 18px;
  text-align: center;
}

.kanban-column__wip {
  font-size: 0.7rem;
  color: var(--color-orange-500);
  font-weight: 600;
}

.kanban-column__body {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  min-height: 48px;
  overflow-y: auto;
}

.kanban-column__drop-indicator {
  height: 2px;
  background: var(--ui-secondary);
  border-radius: 1px;
  margin: -2px 0;
}

.kanban-column__add-btn {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 6px;
  font-size: 0.75rem;
  color: var(--ui-text-muted);
  cursor: pointer;
  border-radius: var(--ui-radius);
  transition:
    background 0.1s ease,
    color 0.1s ease;
}

.kanban-column__add-btn:hover {
  background: var(--ui-bg-elevated);
  color: var(--ui-text);
}

.kanban-column__inline-add {
  padding: 2px 0;
}
</style>
