<template>
  <!-- The move as it happened (from the result); the card under it stays live. -->
  <div
    v-if="move"
    class="mb-1.5 flex items-center gap-1"
  >
    <UBadge
      :label="move.from.title"
      :icon="move.from.icon"
      variant="subtle"
      color="neutral"
      size="sm"
      :ui="{ leadingIcon: move.from.color }"
    />
    <UIcon
      name="i-lucide-arrow-right"
      class="size-3.5 shrink-0 text-dimmed"
    />
    <UBadge
      :label="move.to.title"
      :icon="move.to.icon"
      variant="subtle"
      color="neutral"
      size="sm"
      :ui="{ leadingIcon: move.to.color }"
    />
  </div>
  <KanbanCard
    v-if="card"
    :card="card"
    :card-properties="KANBAN_CARD_PROPERTY_PRESETS.minimal"
    @edit="openInBoard(spec.taskId)"
    @pin-to-chat="pinToChat"
    @delete="requestDelete"
  />
  <div
    v-else
    class="flex items-center gap-1.5 rounded-md bg-elevated/50 px-1 py-1 text-dimmed"
  >
    <UIcon
      name="i-lucide-trash-2"
      class="size-3.5 shrink-0"
    />
    <span class="type-item-title min-w-0 flex-1 truncate line-through">
      {{ spec.snapshot?.title ?? spec.taskId }}
    </span>
    <UBadge
      label="Deleted"
      size="sm"
      variant="subtle"
      color="neutral"
      class="shrink-0"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue'
import type { KanbanCard as KanbanCardType } from '@shared/kanban'
import { KANBAN_CARD_PROPERTY_PRESETS, KANBAN_PRIORITY_RANK } from '@shared/kanban'
import type { WidgetSpec } from '@renderer/utils/kleronToolWidget'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useKanbanCardActions } from '@renderer/composables/useKanbanCardActions'
import { kanbanStatusMeta } from '@renderer/utils/kanbanMeta'
import KanbanCard from '@renderer/components/panels/kanban/KanbanCard.vue'

const props = defineProps<{
  spec: Extract<WidgetSpec, { kind: 'card' }>
}>()

const kanban = useKanbanStore()
const { pinToChat, requestDelete, openInBoard } = useKanbanCardActions()

// Chat can render before the Kanban panel ever mounts; load the board (never
// create it) so the card is live. A failed load leaves the payload snapshot.
onMounted(() => void kanban.ensureLoaded())

/** The tool's payload as a card, for while the board loads (or if it can't). */
const snapshotCard = computed<KanbanCardType>(() => {
  const s = props.spec.snapshot
  const priority = s?.priority && s.priority in KANBAN_PRIORITY_RANK ? s.priority : 'none'
  return {
    taskId: props.spec.taskId,
    title: s?.title ?? props.spec.taskId,
    status: s?.status ?? '',
    priority: priority as KanbanCardType['priority'],
    labels: s?.labels ?? [],
    created: '',
    updated: '',
    order: s?.order ?? 0,
    body: '',
    extra: {}
  }
})

/** Live card; the snapshot until the board loads; null once it's gone from a loaded board. */
const card = computed<KanbanCardType | null>(() => {
  const live = kanban.cardByTaskId(props.spec.taskId)
  if (live) return live
  return kanban.board ? null : snapshotCard.value
})

/** From → To for `move_card`, titled from the board's columns. */
const move = computed(() => {
  const from = props.spec.from
  const to = props.spec.snapshot?.status
  if (!from || !to) return null
  const column = (status: string): { title: string; icon: string; color: string } => ({
    title: kanban.columnTitle(status),
    ...kanbanStatusMeta(status)
  })
  return { from: column(from), to: column(to) }
})
</script>
