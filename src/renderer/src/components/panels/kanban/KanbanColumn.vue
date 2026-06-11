<template>
  <div class="flex flex-col flex-1 min-w-66 max-h-full overflow-hidden">
    <div class="group flex items-center gap-1.5 px-0.5 pt-1 pb-2 shrink-0">
      <UButton
        :icon="collapsed ? 'i-lucide-chevron-right' : 'i-lucide-chevron-down'"
        size="xs"
        variant="ghost"
        color="neutral"
        :aria-label="collapsed ? 'Expand column' : 'Collapse column'"
        @click="collapsed = !collapsed"
      />
      <span class="type-section-label flex-1 min-w-0 text-highlighted truncate">{{
        column.title
      }}</span>
      <UTooltip text="Hide column">
        <UButton
          icon="i-lucide-eye-off"
          size="xs"
          variant="ghost"
          color="neutral"
          aria-label="Hide column"
          class="opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100"
          @click="emit('hide', column.id)"
        />
      </UTooltip>
      <UBadge
        v-if="column.wipLimit && columnCards.length >= column.wipLimit"
        :label="`${columnCards.length}/${column.wipLimit}`"
        variant="soft"
        color="warning"
        size="sm"
        :title="`WIP limit: ${column.wipLimit}`"
      />
      <UBadge
        v-else
        :label="String(columnCards.length)"
        variant="soft"
        color="neutral"
        size="sm"
      />
    </div>

    <div
      v-if="!collapsed"
      class="flex flex-col gap-1.5 px-0.5 pt-0.5 pb-1 min-h-0 flex-1 overflow-y-auto"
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
          class="h-0.5 -my-0.5 rounded-full bg-secondary"
        />
        <KanbanCard
          :card="card"
          :density="density"
          @edit="emit('edit', $event)"
          @open-file="emit('open-file', $event)"
          @pin-to-chat="emit('pin-to-chat', $event)"
          @delete="emit('delete', $event)"
        />
      </template>
      <div
        v-if="dropIndex === columnCards.length"
        class="h-0.5 -my-0.5 rounded-full bg-secondary"
      />

      <UButton
        v-if="!addingCard"
        icon="i-lucide-plus"
        label="Add card"
        size="xs"
        variant="ghost"
        color="neutral"
        block
        class="justify-start"
        @click="startAdd"
      />
      <div
        v-else
        class="py-0.5"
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
import type { KanbanCard as KanbanCardType, KanbanColumn, KanbanCardDensity } from '@shared/kanban'
import { KANBAN_CARD_MIME } from '@shared/kanban'
import type { KanbanCardDragPayload } from '@shared/kanban'
import KanbanCard from './KanbanCard.vue'

const props = defineProps<{
  column: KanbanColumn
  cards: KanbanCardType[]
  density: KanbanCardDensity
}>()

const emit = defineEmits<{
  edit: [card: KanbanCardType]
  'open-file': [card: KanbanCardType]
  'pin-to-chat': [card: KanbanCardType]
  delete: [card: KanbanCardType]
  move: [taskId: string, fromStatus: string, toStatus: string, order: number]
  create: [status: string, title: string]
  hide: [columnId: string]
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
  const cardEls = Array.from(body.querySelectorAll<HTMLElement>('[draggable="true"]'))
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
