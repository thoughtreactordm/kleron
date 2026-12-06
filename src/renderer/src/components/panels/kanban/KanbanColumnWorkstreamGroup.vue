<template>
  <div
    class="rounded-lg border p-1.5 -mx-1.5 transition-colors"
    :class="
      headerHovered || groupDragging
        ? 'border-default/60 bg-elevated/35'
        : 'border-transparent bg-transparent'
    "
    :data-workstream-group="group.key"
    :data-group-revealed="headerHovered || groupDragging ? 'true' : 'false'"
  >
    <UCollapsible :open="!collapsed">
      <!-- Draggable workstream sub-header: hovering softly reveals the container
           around this group's cards with zero layout shift. -->
      <div
        class="group/ws relative flex items-center gap-1.5 px-1 py-1 rounded-md select-none cursor-grab active:cursor-grabbing"
        draggable="true"
        :data-workstream-group-header="group.key"
        @pointerenter="headerHovered = true"
        @pointerleave="headerHovered = false"
        @dragstart="onDragStart"
        @dragend="onDragEnd"
      >
        <UButton
          :icon="collapsed ? 'i-lucide-chevron-right' : 'i-lucide-chevron-down'"
          size="xs"
          variant="ghost"
          color="neutral"
          :aria-expanded="!collapsed"
          :aria-label="collapsed ? `Expand ${groupLabel} group` : `Collapse ${groupLabel} group`"
          :data-group-collapse-btn="group.key"
          @click.stop="emit('toggle-collapse')"
        />

        <span
          v-if="group.workstream"
          class="size-2 shrink-0 rounded-full"
          :style="workstreamDotStyle(group.workstream.color)"
          aria-hidden="true"
        />
        <UIcon
          v-else
          name="i-lucide-circle-dashed"
          class="size-3.5 shrink-0 text-dimmed"
          aria-hidden="true"
        />

        <span class="type-micro font-medium text-toned truncate flex-1 min-w-0">
          {{ groupLabel }}
        </span>

        <!-- Count sits flush-right at rest; cross-fades out when hover/focus/drag/selection
             reveals the overlaid action cluster in the same right-edge slot. -->
        <span
          class="type-micro text-dimmed tabular-nums shrink-0 pr-1 transition-opacity"
          :class="
            actionsVisible
              ? 'opacity-0 pointer-events-none'
              : 'opacity-100 group-focus-within/ws:opacity-0'
          "
          data-workstream-group-count
        >
          {{ group.cards.length }}
        </span>

        <div
          class="absolute right-1 inset-y-0 flex items-center gap-0.5 pl-2 rounded-r-md transition-opacity"
          :class="
            actionsVisible
              ? 'opacity-100 bg-elevated/90'
              : 'opacity-0 pointer-events-none group-focus-within/ws:opacity-100 group-focus-within/ws:pointer-events-auto group-focus-within/ws:bg-elevated/90'
          "
        >
          <UIcon
            name="i-lucide-grip-vertical"
            class="size-3.5 text-dimmed shrink-0"
            aria-hidden="true"
          />
          <IconButton
            :label="
              allGroupSelected ? `Clear ${groupLabel} selection` : `Select ${groupLabel} group`
            "
            icon="i-lucide-check-check"
            size="xs"
            variant="ghost"
            :color="allGroupSelected ? 'primary' : 'neutral'"
            :data-select-group="group.key"
            @click.stop="kanban.selectGroupInColumn(columnId, group.key)"
          />
        </div>
      </div>

      <template #content>
        <div class="flex flex-col gap-1.5 pt-1">
          <div
            v-for="(card, idx) in group.cards"
            :key="card.taskId"
            :data-task-id="card.taskId"
            class="shrink-0"
          >
            <div
              v-if="dropIndex === startIndex + idx"
              class="h-0.5 -my-0.5 rounded-full bg-secondary"
            />
            <KanbanCard
              :card="card"
              :card-properties="cardProperties"
              hide-workstream
              @edit="emit('edit', $event)"
              @pin-to-chat="emit('pin-to-chat', $event)"
              @delete="emit('delete', $event)"
            />
          </div>
        </div>
      </template>
    </UCollapsible>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { KanbanCard as KanbanCardType, KanbanCardProperties } from '@shared/kanban'
import IconButton from '@renderer/components/shared/IconButton.vue'
import { useKanbanStore, type KanbanWorkstreamGroup } from '@renderer/stores/kanban'
import { useKanbanDnd } from '@renderer/composables/useKanbanDnd'
import { workstreamDotStyle } from '@renderer/utils/workstreamColor'
import KanbanCard from './KanbanCard.vue'

const props = defineProps<{
  columnId: string
  group: KanbanWorkstreamGroup
  cardProperties?: KanbanCardProperties
  collapsed: boolean
  dropIndex: number | null
  startIndex: number
}>()

const emit = defineEmits<{
  'toggle-collapse': []
  edit: [card: KanbanCardType]
  'pin-to-chat': [card: KanbanCardType]
  delete: [card: KanbanCardType]
}>()

const kanban = useKanbanStore()
const { onGroupDragStart, onCardDragEnd } = useKanbanDnd()

const headerHovered = ref(false)
const groupDragging = ref(false)

const groupLabel = computed(() => {
  const ws = props.group.workstream
  if (!ws) return 'Unassigned'
  return ws.name ? `${ws.tag} · ${ws.name}` : ws.tag
})

const allGroupSelected = computed(
  () =>
    props.group.cards.length > 0 &&
    props.group.cards.every((c) => kanban.selectedCardIds.has(c.taskId))
)

const actionsVisible = computed(
  () => headerHovered.value || groupDragging.value || allGroupSelected.value
)

function onDragStart(e: DragEvent): void {
  groupDragging.value = true
  onGroupDragStart(e, props.group.cards, groupLabel.value)
}

function onDragEnd(): void {
  groupDragging.value = false
  onCardDragEnd()
}
</script>
