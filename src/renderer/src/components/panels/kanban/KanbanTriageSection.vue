<template>
  <div class="kanban-triage">
    <UCollapsible v-model:open="open">
      <template #default="{ open: isOpen }">
        <div class="kanban-triage__header">
          <UIcon
            :name="isOpen ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
            class="size-3.5 text-muted"
          />
          <span class="kanban-triage__label">Triage</span>
          <UBadge
            :label="String(cards.length)"
            variant="soft"
            color="warning"
            size="xs"
          />
        </div>
      </template>

      <template #content>
        <div class="kanban-triage__body">
          <div
            v-for="card in groupedCards"
            :key="card.taskId"
            class="kanban-triage__item"
          >
            <div class="kanban-triage__item-info">
              <UBadge
                :label="kindLabel(card.triageKind)"
                variant="soft"
                :color="kindColor(card.triageKind)"
                size="xs"
              />
              <span class="kanban-triage__item-title">{{ card.title }}</span>
            </div>
            <div class="kanban-triage__item-actions">
              <USelect
                :model-value="''"
                :items="acceptItems"
                value-key="value"
                placeholder="Accept →"
                size="xs"
                class="w-28"
                @update:model-value="(v) => v && emit('accept', card, v)"
              />
              <UButton
                size="xs"
                variant="ghost"
                color="neutral"
                icon="i-lucide-x"
                title="Dismiss"
                @click="emit('dismiss', card)"
              />
            </div>
          </div>
        </div>
      </template>
    </UCollapsible>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import type { KanbanCard, KanbanColumn, KanbanTriageKind } from '@shared/kanban'

const props = defineProps<{
  cards: KanbanCard[]
  columns: KanbanColumn[]
}>()

const emit = defineEmits<{
  accept: [card: KanbanCard, toStatus: string]
  dismiss: [card: KanbanCard]
}>()

const open = ref(true)

const groupedCards = computed(() =>
  [...props.cards].sort((a, b) => {
    const kindOrder = ['bug', 'human-verify', 'suggestion']
    return kindOrder.indexOf(a.triageKind ?? '') - kindOrder.indexOf(b.triageKind ?? '')
  })
)

const acceptItems = computed(() => props.columns.map((c) => ({ label: c.title, value: c.id })))

function kindLabel(kind: KanbanTriageKind | undefined): string {
  switch (kind) {
    case 'bug':
      return 'bug'
    case 'suggestion':
      return 'suggestion'
    case 'human-verify':
      return 'verify'
    default:
      return 'triage'
  }
}

function kindColor(kind: KanbanTriageKind | undefined): 'error' | 'warning' | 'info' | 'neutral' {
  switch (kind) {
    case 'bug':
      return 'error'
    case 'human-verify':
      return 'warning'
    case 'suggestion':
      return 'info'
    default:
      return 'neutral'
  }
}
</script>

<style scoped>
.kanban-triage {
  border-bottom: 1px solid var(--ui-border);
  background: color-mix(in oklab, var(--ui-bg-muted) 60%, transparent);
}

.kanban-triage__header {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 14px;
  cursor: pointer;
  user-select: none;
  width: 100%;
  background: transparent;
  border: none;
}

.kanban-triage__label {
  font-size: 0.75rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--ui-text-highlighted);
}

.kanban-triage__body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 14px 10px;
}

.kanban-triage__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 8px;
  background: var(--ui-bg-elevated);
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius);
}

.kanban-triage__item-info {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}

.kanban-triage__item-title {
  font-size: 0.8125rem;
  color: var(--ui-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kanban-triage__item-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
</style>
