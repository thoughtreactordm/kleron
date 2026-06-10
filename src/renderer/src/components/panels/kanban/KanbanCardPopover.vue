<template>
  <UDropdownMenu
    :items="items"
    :content="{ align: 'end' }"
    @click.stop
  >
    <UButton
      icon="i-lucide-ellipsis"
      size="xs"
      variant="ghost"
      color="neutral"
      class="kanban-card-popover__btn"
      @click.stop
    />
  </UDropdownMenu>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { KanbanCard } from '@shared/kanban'
import type { ContextMenuItem } from '@nuxt/ui'

const props = defineProps<{ card: KanbanCard }>()
const emit = defineEmits<{
  edit: [card: KanbanCard]
  'open-file': [card: KanbanCard]
  'pin-to-chat': [card: KanbanCard]
  delete: [card: KanbanCard]
}>()

const items = computed<ContextMenuItem[][]>(() => [
  [
    {
      label: 'Edit',
      icon: 'i-lucide-pencil',
      onSelect: () => emit('edit', props.card)
    },
    {
      label: 'Open file',
      icon: 'i-lucide-external-link',
      onSelect: () => emit('open-file', props.card)
    },
    {
      label: 'Pin to Chat',
      icon: 'i-lucide-pin',
      onSelect: () => emit('pin-to-chat', props.card)
    }
  ],
  [
    {
      label: 'Delete',
      icon: 'i-lucide-trash-2',
      color: 'error' as const,
      onSelect: () => emit('delete', props.card)
    }
  ]
])
</script>

<style scoped>
.kanban-card-popover__btn {
  opacity: 0;
  flex-shrink: 0;
  transition: opacity 0.1s ease;
}

.kanban-card:hover .kanban-card-popover__btn,
.kanban-card-popover__btn:focus-visible {
  opacity: 1;
}
</style>
