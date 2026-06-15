<template>
  <div
    class="flex flex-col flex-1 min-w-66 max-h-full scroll-m-3"
    :class="{ 'self-start': collapsed }"
    :data-column-id="column.id"
  >
    <div
      class="group flex items-center gap-1.5 p-1 mb-1 shrink-0 rounded-md transition-colors"
      :class="{ 'bg-primary/5': isColumnSelected }"
    >
      <UButton
        :icon="collapsed ? 'i-lucide-chevron-right' : 'i-lucide-chevron-down'"
        size="xs"
        variant="ghost"
        color="neutral"
        :aria-label="collapsed ? 'Expand column' : 'Collapse column'"
        @click.stop="collapsed = !collapsed"
      />
      <span
        class="type-section-label flex-1 min-w-0 truncate cursor-pointer"
        :class="isColumnSelected ? 'text-primary' : 'text-highlighted'"
        @click.stop="onSelectColumn"
        >{{ column.title }}</span
      >
      <UTooltip
        v-if="columnCards.length > 0"
        :text="allSelected ? 'Clear selection' : 'Select all'"
      >
        <UButton
          icon="i-lucide-check-check"
          size="xs"
          variant="ghost"
          :color="allSelected ? 'primary' : 'neutral'"
          :aria-label="allSelected ? 'Clear selection' : 'Select all cards in column'"
          class="transition focus-visible:opacity-100"
          :class="allSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'"
          @click.stop="kanban.selectAllInColumn(column.id)"
        />
      </UTooltip>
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
        variant="subtle"
        :color="isColumnSelected ? 'primary' : 'neutral'"
        size="sm"
      />
    </div>

    <div
      v-if="!collapsed"
      class="flex flex-col min-h-0 flex-1 rounded-lg ring-2 transition-colors"
      :class="
        dropIndex !== null
          ? 'bg-elevated/40 ring-primary/40'
          : isColumnSelected
            ? 'ring-muted/50'
            : 'ring-transparent'
      "
      @click.self="onSelectColumn"
      @dragover="onColumnDragOver"
      @dragleave="onColumnDragLeave"
      @drop="onColumnDrop($event, column.id)"
    >
      <div
        ref="scrollEl"
        class="flex flex-col gap-1.5 p-2 min-h-0 flex-1 overflow-y-auto scrollbar-thin"
        :class="canScrollDown ? FADE_MASK : ''"
        @scroll="updateScrollFade"
        @click.self="onSelectColumn"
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
            @pin-to-chat="emit('pin-to-chat', $event)"
            @delete="emit('delete', $event)"
          />
        </template>
        <div
          v-if="dropIndex === columnCards.length"
          class="h-0.5 -my-0.5 rounded-full bg-secondary"
        />

        <UButton
          v-if="!adding"
          icon="i-lucide-plus"
          label="Add card"
          size="xs"
          variant="ghost"
          color="neutral"
          block
          class="justify-start"
          @click.stop="startAdd"
        />
        <div
          v-else
          class="py-0.5"
        >
          <UInput
            v-model="newCardTitle"
            autofocus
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
  </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick, watch, onBeforeUnmount } from 'vue'
import type { KanbanCard as KanbanCardType, KanbanColumn, KanbanCardDensity } from '@shared/kanban'
import { useKanbanDnd } from '@renderer/composables/useKanbanDnd'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import KanbanCard from './KanbanCard.vue'

const props = defineProps<{
  column: KanbanColumn
  cards: KanbanCardType[]
  density: KanbanCardDensity
}>()

const emit = defineEmits<{
  edit: [card: KanbanCardType]
  'pin-to-chat': [card: KanbanCardType]
  delete: [card: KanbanCardType]
  create: [status: string, title: string, workstream?: string]
  hide: [columnId: string]
}>()

// Card moves go straight to the kanban store via the shared DnD composable;
// `dropIndex` is this column's own drop-indicator position.
const { dropIndex, onColumnDragOver, onColumnDragLeave, onColumnDrop } = useKanbanDnd()

const kanban = useKanbanStore()
const settingsStore = useSettingsStore()
const isColumnSelected = computed(() => kanban.selectedColumnId === props.column.id)

// The inline "add card" input is store-driven so the board's Enter shortcut can
// open it on the selected column.
const adding = computed(() => kanban.addingInColumnId === props.column.id)

const collapsed = ref(false)
const newCardTitle = ref('')

const columnCards = computed(() => [...props.cards].sort((a, b) => a.order - b.order))

// True when every card in this column is selected — drives the Select-All
// button's active state and clear-vs-select toggle label.
const allSelected = computed(
  () =>
    columnCards.value.length > 0 &&
    columnCards.value.every((c) => kanban.selectedCardIds.has(c.taskId))
)

// Soft gradient fade on the bottom edge of the scroll area, shown only while
// there's more to scroll — it signals overflow and softens the hard cut-off
// without dimming the last card / Add button once you've reached the bottom.
// Tailwind arbitrary mask utility (no scoped CSS); -webkit- pair for safety.
const FADE_MASK =
  '[mask-image:linear-gradient(to_bottom,black_90%,transparent)] ' +
  '[-webkit-mask-image:linear-gradient(to_bottom,black_90%,transparent)]'

const scrollEl = ref<HTMLElement | null>(null)
const canScrollDown = ref(false)

function updateScrollFade(): void {
  const el = scrollEl.value
  canScrollDown.value = !!el && el.scrollHeight - el.scrollTop - el.clientHeight > 4
}

// Re-evaluate whenever the card list changes (height shifts without a scroll or
// element-size change). The ResizeObserver below covers column resize.
watch(columnCards, () => nextTick(updateScrollFade))

// (Re)attach to the scroll element — the ref flips to null/back when the column
// is collapsed/expanded, so observe it here rather than in onMounted.
let resizeObserver: ResizeObserver | null = null
watch(
  scrollEl,
  (el) => {
    resizeObserver?.disconnect()
    if (el) {
      resizeObserver = new ResizeObserver(() => updateScrollFade())
      resizeObserver.observe(el)
      nextTick(updateScrollFade)
    } else {
      canScrollDown.value = false
    }
  },
  { flush: 'post' }
)
onBeforeUnmount(() => resizeObserver?.disconnect())

function onSelectColumn(): void {
  kanban.selectColumn(props.column.id)
}

// The input is freshly mounted each time `adding` flips true, so the UInput
// `autofocus` prop focuses it on open — whether opened by the Add button or the
// Enter shortcut. Start from an empty title each time.
function startAdd(): void {
  newCardTitle.value = ''
  kanban.setAddingColumn(props.column.id)
}

// When workstreams force assignment, seed the quick-add with the last-used
// stream so the card lands assigned (editable after); fall back to the first
// stream so the card is never orphaned. Otherwise leave it unassigned.
function quickAddWorkstream(): string | undefined {
  const cfg = kanban.workstreamConfig
  if (!settingsStore.get('workstreams.enabled') || !cfg.forceAssignment) return undefined
  return kanban.lastUsedWorkstream ?? kanban.workstreams[0]?.tag
}

function confirmAdd(): void {
  const title = newCardTitle.value.trim()
  if (title) emit('create', props.column.id, title, quickAddWorkstream())
  cancelAdd()
}

function cancelAdd(): void {
  if (kanban.addingInColumnId === props.column.id) kanban.setAddingColumn(null)
  newCardTitle.value = ''
}
</script>
