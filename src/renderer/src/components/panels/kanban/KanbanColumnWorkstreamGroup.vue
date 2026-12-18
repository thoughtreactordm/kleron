<template>
  <div
    class="rounded-lg border p-1.5 -mx-1.5 transition-colors"
    :class="
      assignDropOver
        ? 'border-primary/60 bg-primary/10 ring-1 ring-primary/40'
        : headerHovered || groupDragging
          ? 'border-default/60 bg-elevated/35'
          : 'border-transparent bg-transparent'
    "
    :data-workstream-group="group.key"
    :data-group-revealed="headerHovered || groupDragging ? 'true' : 'false'"
    :data-assign-drop-over="assignDropOver ? 'true' : 'false'"
    @dragover="onGroupDragOver"
    @dragleave="onGroupDragLeave"
    @drop="onGroupDrop"
  >
    <UCollapsible :open="!collapsed">
      <!-- Draggable workstream sub-header: hovering softly reveals the container
           around this group's cards with zero layout shift. -->
      <!-- eslint-disable-next-line kleron-a11y/no-static-element-interactions -- double-click to scope is a pointer shortcut; the group menu's "Scope to" item is the keyboard path -->
      <div
        class="group/ws flex items-center gap-1.5 px-1 py-1 rounded-md select-none cursor-grab active:cursor-grabbing"
        draggable="true"
        :data-workstream-group-header="group.key"
        @pointerenter="headerHovered = true"
        @pointerleave="headerHovered = false"
        @dragstart="onDragStart"
        @dragend="onDragEnd"
        @dblclick.stop="onHeaderDblClick"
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

        <div class="flex items-center gap-0.5 shrink-0">
          <span
            class="type-micro text-dimmed tabular-nums pr-0.5"
            data-workstream-group-count
          >
            {{ group.cards.length }}
          </span>

          <UTooltip
            v-if="allGroupSelected"
            text="Clear selection"
          >
            <UButton
              icon="i-lucide-check-check"
              size="xs"
              variant="ghost"
              color="primary"
              :aria-label="`Clear ${groupLabel} selection`"
              :data-select-group="group.key"
              @click.stop="kanban.selectGroupInColumn(columnId, group.key)"
            />
          </UTooltip>

          <UDropdownMenu
            :items="groupMenuItems"
            :content="{ align: 'end' }"
          >
            <UTooltip text="Group actions">
              <UButton
                icon="i-lucide-ellipsis"
                size="xs"
                variant="ghost"
                color="neutral"
                :aria-label="`${groupLabel} group actions`"
                class="opacity-70 transition group-hover/ws:opacity-100 focus-visible:opacity-100"
                :data-group-menu-btn="group.key"
                @click.stop
              />
            </UTooltip>
          </UDropdownMenu>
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
              v-if="dropIndex === startIndex + idx && !assignDropOver"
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
import type { DropdownMenuItem } from '@nuxt/ui'
import {
  KANBAN_CARD_MIME,
  type KanbanCard as KanbanCardType,
  type KanbanCardProperties
} from '@shared/kanban'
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
  'assign-over': [active: boolean]
  edit: [card: KanbanCardType]
  'pin-to-chat': [card: KanbanCardType]
  delete: [card: KanbanCardType]
}>()

const kanban = useKanbanStore()
const {
  onGroupDragStart,
  onCardDragEnd,
  readDragPayload,
  hasUnassignedCardsInDrag,
  onDropToWorkstream
} = useKanbanDnd()

const headerHovered = ref(false)
const groupDragging = ref(false)
const assignDropOver = ref(false)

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

const groupMenuItems = computed<DropdownMenuItem[][]>(() => {
  const primary: DropdownMenuItem[] = [
    {
      label: allGroupSelected.value ? 'Clear selection' : 'Select all',
      icon: 'i-lucide-check-check',
      onSelect: () => kanban.selectGroupInColumn(props.columnId, props.group.key)
    },
    {
      label: props.collapsed ? 'Expand group' : 'Collapse group',
      icon: props.collapsed ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right',
      onSelect: () => emit('toggle-collapse')
    }
  ]
  if (props.group.workstream) {
    const tag = props.group.workstream.tag
    return [
      primary,
      [
        {
          label: `Scope to ${tag}`,
          icon: 'i-lucide-arrow-up-right',
          onSelect: () => kanban.setActiveScope(tag)
        }
      ]
    ]
  }
  return [primary]
})

function setAssignDropOver(active: boolean): void {
  if (assignDropOver.value === active) return
  assignDropOver.value = active
  emit('assign-over', active)
}

function onGroupDragOver(e: DragEvent): void {
  if (!props.group.workstream) return
  if (!e.dataTransfer?.types.includes(KANBAN_CARD_MIME)) return
  if (!hasUnassignedCardsInDrag()) return
  e.preventDefault()
  e.stopPropagation()
  e.dataTransfer.dropEffect = 'move'
  setAssignDropOver(true)
}

function onGroupDragLeave(e: DragEvent): void {
  if (!assignDropOver.value) return
  const related = e.relatedTarget as Node | null
  if (!related || !(e.currentTarget as HTMLElement).contains(related)) {
    setAssignDropOver(false)
  }
}

function onGroupDrop(e: DragEvent): void {
  const ws = props.group.workstream
  if (!ws) return
  if (!e.dataTransfer?.types.includes(KANBAN_CARD_MIME)) return
  const payload = readDragPayload(e)
  if (!hasUnassignedCardsInDrag(payload)) return
  e.preventDefault()
  e.stopPropagation()
  setAssignDropOver(false)
  void onDropToWorkstream(ws.tag, {
    targetStatus: props.columnId,
    index: props.startIndex + props.group.cards.length,
    payload
  })
}

/**
 * Double-clicking the header drills into the workstream's scoped board (Q4).
 * Its controls (collapse chevron, selection, menu) keep their own clicks: a
 * double-click on one of them does nothing beyond its two clicks.
 */
function onHeaderDblClick(e: MouseEvent): void {
  const ws = props.group.workstream
  if (!ws) return
  if (e.target instanceof Element && e.target.closest('button, a, input, [role="button"]')) return
  kanban.setActiveScope(ws.tag)
}

function onDragStart(e: DragEvent): void {
  if (e.target instanceof Element && e.target.closest('button')) {
    e.preventDefault()
    return
  }
  groupDragging.value = true
  onGroupDragStart(e, props.group.cards, groupLabel.value)
}

function onDragEnd(): void {
  groupDragging.value = false
  setAssignDropOver(false)
  onCardDragEnd()
}
</script>
