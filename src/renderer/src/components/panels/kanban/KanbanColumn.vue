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
      <UPopover :content="{ align: 'end' }">
        <UTooltip text="Filter cards">
          <UButton
            icon="i-lucide-filter"
            size="xs"
            variant="ghost"
            :color="filterActive ? 'primary' : 'neutral'"
            :aria-label="filterActive ? 'Edit column filter' : 'Filter column'"
            class="transition focus-visible:opacity-100"
            :class="filterActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'"
            @click.stop
          />
        </UTooltip>
        <template #content>
          <div
            class="w-60 p-2.5 flex flex-col gap-3"
            @click.stop
          >
            <template v-if="hasFilterOptions">
              <div
                v-if="priorityOptions.length"
                class="flex flex-col gap-1.5"
              >
                <p class="type-section-label text-muted">Priority</p>
                <div class="flex flex-wrap gap-1">
                  <UButton
                    v-for="opt in priorityOptions"
                    :key="opt.value"
                    :label="opt.label"
                    :icon="opt.icon"
                    size="xs"
                    :variant="filter.priority === opt.value ? 'soft' : 'subtle'"
                    :color="filter.priority === opt.value ? 'primary' : 'neutral'"
                    @click="
                      setFilter({ priority: filter.priority === opt.value ? undefined : opt.value })
                    "
                  />
                </div>
              </div>

              <div
                v-if="agentOptions.length"
                class="flex flex-col gap-1.5"
              >
                <p class="type-section-label text-muted">Agent</p>
                <div class="flex flex-wrap gap-1">
                  <UButton
                    v-for="opt in agentOptions"
                    :key="opt.value"
                    :label="opt.label"
                    :icon="opt.icon"
                    size="xs"
                    :variant="filter.agent === opt.value ? 'soft' : 'subtle'"
                    :color="filter.agent === opt.value ? 'primary' : 'neutral'"
                    @click="
                      setFilter({ agent: filter.agent === opt.value ? undefined : opt.value })
                    "
                  />
                </div>
              </div>

              <div
                v-if="workstreamsEnabled && workstreamOptions.length"
                class="flex flex-col gap-1.5"
              >
                <p class="type-section-label text-muted">Workstream</p>
                <div class="flex flex-wrap gap-1">
                  <UButton
                    v-for="opt in workstreamOptions"
                    :key="opt.value"
                    :label="opt.label"
                    icon="i-lucide-layers"
                    size="xs"
                    :variant="filter.workstream === opt.value ? 'soft' : 'subtle'"
                    :color="filter.workstream === opt.value ? 'primary' : 'neutral'"
                    @click="
                      setFilter({
                        workstream: filter.workstream === opt.value ? undefined : opt.value
                      })
                    "
                  />
                </div>
              </div>
            </template>
            <p
              v-else
              class="type-supporting text-muted"
            >
              No cards to filter.
            </p>

            <template v-if="filterActive">
              <USeparator />
              <UButton
                block
                size="xs"
                variant="ghost"
                color="neutral"
                icon="i-lucide-filter-x"
                label="Clear filters"
                @click="kanban.clearColumnFilter(column.id)"
              />
            </template>
          </div>
        </template>
      </UPopover>
      <UDropdownMenu
        :items="sortMenuItems"
        :content="{ align: 'end' }"
      >
        <UTooltip text="Sort cards">
          <UButton
            icon="i-lucide-arrow-up-down"
            size="xs"
            variant="ghost"
            :color="sortActive ? 'primary' : 'neutral'"
            :aria-label="sortActive ? 'Edit column sort' : 'Sort column'"
            class="transition focus-visible:opacity-100"
            :class="sortActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'"
            @click.stop
          />
        </UTooltip>
      </UDropdownMenu>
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
      <UTooltip
        v-if="column.wipLimit && totalCount >= column.wipLimit"
        :text="`WIP limit: ${column.wipLimit}`"
      >
        <UBadge
          :label="`${totalCount}/${column.wipLimit}`"
          variant="soft"
          color="warning"
          size="sm"
        />
      </UTooltip>
      <UTooltip
        v-else
        :text="filterActive ? `${columnCards.length} of ${totalCount} shown` : undefined"
      >
        <UBadge
          :label="countLabel"
          variant="subtle"
          :color="filterActive || isColumnSelected ? 'primary' : 'neutral'"
          size="sm"
        />
      </UTooltip>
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
      <TransitionGroup
        ref="listRef"
        tag="div"
        class="flex flex-col gap-1.5 p-2 min-h-0 flex-1 overflow-y-auto"
        :class="canScrollDown ? SCROLL_FADE_MASK : ''"
        :css="false"
        @before-leave="exit.onBeforeLeave"
        @leave="exit.onLeave"
        @after-leave="onAfterLeave"
        @leave-cancelled="onLeaveCancelled"
        @scroll="updateScrollFade"
        @click.self="onSelectColumn"
      >
        <div
          v-for="(card, idx) in columnCards"
          :key="card.taskId"
          :data-task-id="card.taskId"
          class="shrink-0"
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
        </div>
        <div
          v-show="dropIndex === columnCards.length"
          key="drop-tail"
          class="h-0.5 -my-0.5 rounded-full bg-secondary"
        />

        <UButton
          v-if="!adding"
          key="add-card"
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
          key="add-form"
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
      </TransitionGroup>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick, watch, type ComponentPublicInstance } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import type {
  KanbanCard as KanbanCardType,
  KanbanColumn,
  KanbanCardDensity,
  KanbanColumnFilter,
  KanbanColumnSortKey,
  KanbanPriority
} from '@shared/kanban'
import { useKanbanDnd } from '@renderer/composables/useKanbanDnd'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { SCROLL_FADE_MASK, useScrollFade } from '@renderer/composables/useScrollFade'
import { useCardExitTransition } from '@renderer/composables/useCardExitTransition'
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
const { getAgentById } = useAgentConfig()
const isColumnSelected = computed(() => kanban.selectedColumnId === props.column.id)
const workstreamsEnabled = computed(() => settingsStore.get('workstreams.enabled'))

// The inline "add card" input is store-driven so the board's Enter shortcut can
// open it on the selected column.
const adding = computed(() => kanban.addingInColumnId === props.column.id)

const collapsed = ref(false)
const newCardTitle = ref('')

// Display list: the column's cards narrowed by its per-column filter, then laid
// out by its display sort. Manual sort falls back to drag order; both store
// helpers are pure (no `props.cards` mutation).
const columnCards = computed(() =>
  kanban.sortColumnCards(props.column.id, kanban.filterColumnCards(props.column.id, props.cards))
)

// ── per-column filter ─────────────────────────────────────────────────────────
// The active filter + whether any dimension is constrained drive the header
// button's active state and the count badge's filtered/total readout.
const filter = computed(() => kanban.columnFilterFor(props.column.id))
const filterActive = computed(() => kanban.isColumnFiltered(props.column.id))

// `totalCount` is the column's card count before its own filter (but after the
// board-wide search) — the denominator for the badge and the WIP comparison.
const totalCount = computed(() => props.cards.length)
const countLabel = computed(() =>
  filterActive.value ? `${columnCards.value.length}/${totalCount.value}` : String(totalCount.value)
)

// Filter options derive from the column's UNFILTERED cards, so narrowing one
// dimension never empties the choices offered for another.
const PRIORITY_FILTER_META: Record<KanbanPriority, { label: string; icon: string }> = {
  none: { label: 'None', icon: 'i-lucide-minus' },
  low: { label: 'Low', icon: 'i-lucide-chevrons-down' },
  medium: { label: 'Medium', icon: 'i-lucide-equal' },
  high: { label: 'High', icon: 'i-lucide-chevrons-up' },
  urgent: { label: 'Urgent', icon: 'i-lucide-flame' }
}
const PRIORITY_FILTER_ORDER: KanbanPriority[] = ['urgent', 'high', 'medium', 'low', 'none']

const priorityOptions = computed(() => {
  const present = new Set(props.cards.map((c) => c.priority))
  return PRIORITY_FILTER_ORDER.filter((p) => present.has(p)).map((p) => ({
    value: p,
    label: PRIORITY_FILTER_META[p].label,
    icon: PRIORITY_FILTER_META[p].icon
  }))
})

const agentOptions = computed(() => {
  const ids = new Set<string>()
  for (const c of props.cards) if (c.agent) ids.add(c.agent)
  return [...ids].map((id) => {
    const a = getAgentById(id)
    return { value: id, label: a?.label ?? id, icon: a?.icon ?? 'i-lucide-bot' }
  })
})

const workstreamOptions = computed(() => {
  const tags = new Set<string>()
  for (const c of props.cards) if (c.workstream) tags.add(c.workstream)
  return [...tags].map((tag) => ({ value: tag, label: kanban.workstreamByTag(tag)?.name ?? tag }))
})

const hasFilterOptions = computed(
  () =>
    priorityOptions.value.length > 0 ||
    agentOptions.value.length > 0 ||
    (workstreamsEnabled.value && workstreamOptions.value.length > 0)
)

function setFilter(patch: Partial<KanbanColumnFilter>): void {
  kanban.setColumnFilter(props.column.id, patch)
}

// ── per-column sort ───────────────────────────────────────────────────────────
const sort = computed(() => kanban.columnSortFor(props.column.id))
const sortActive = computed(() => kanban.isColumnSorted(props.column.id))

const SORT_OPTIONS: { key: KanbanColumnSortKey; label: string; icon: string }[] = [
  { key: 'order', label: 'Manual', icon: 'i-lucide-grip-vertical' },
  { key: 'created', label: 'Date created', icon: 'i-lucide-calendar' },
  { key: 'title', label: 'Name', icon: 'i-lucide-case-sensitive' },
  { key: 'priority', label: 'Priority', icon: 'i-lucide-flag' }
]

// First group picks the key (check-marked when active); the second group toggles
// direction (disabled under Manual, where order is the persisted drag sequence).
const sortMenuItems = computed<DropdownMenuItem[][]>(() => {
  const s = sort.value
  const keyItems: DropdownMenuItem[] = SORT_OPTIONS.map((o) => ({
    label: o.label,
    icon: o.key === s.key ? 'i-lucide-check' : o.icon,
    onSelect: () => kanban.setColumnSort(props.column.id, { key: o.key, dir: s.dir })
  }))
  const dirItem: DropdownMenuItem = {
    label: s.dir === 'asc' ? 'Ascending' : 'Descending',
    icon: s.dir === 'asc' ? 'i-lucide-arrow-up-narrow-wide' : 'i-lucide-arrow-down-wide-narrow',
    disabled: s.key === 'order',
    onSelect: () =>
      kanban.setColumnSort(props.column.id, { key: s.key, dir: s.dir === 'asc' ? 'desc' : 'asc' })
  }
  return [keyItems, [dirItem]]
})

// True when every card in this column is selected — drives the Select-All
// button's active state and clear-vs-select toggle label.
const allSelected = computed(
  () =>
    columnCards.value.length > 0 &&
    columnCards.value.every((c) => kanban.selectedCardIds.has(c.taskId))
)

// TransitionGroup's template ref is the component instance. Class and the
// scroll listener fall through to the rendered tag; the ref does not, so the
// scroll-fade watcher reads `$el`.
const listRef = ref<ComponentPublicInstance | null>(null)
const scrollEl = ref<HTMLElement | null>(null)
watch(
  listRef,
  (inst) => {
    const el = inst?.$el
    scrollEl.value = el instanceof HTMLElement ? el : null
  },
  { flush: 'post' }
)
const { canScrollDown, update: updateScrollFade } = useScrollFade(scrollEl)
const exit = useCardExitTransition()

function onAfterLeave(el: Element): void {
  exit.onAfterLeave(el)
  nextTick(updateScrollFade)
}

function onLeaveCancelled(el: Element): void {
  exit.onLeaveCancelled(el)
  nextTick(updateScrollFade)
}

// Re-evaluate whenever the card list changes (height shifts without a scroll or
// element-size change). useScrollFade's ResizeObserver covers column resize.
watch(columnCards, () => nextTick(updateScrollFade))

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
