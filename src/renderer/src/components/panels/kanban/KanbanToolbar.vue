<template>
  <PanelHeader>
    <div class="flex min-w-0 flex-1 items-center gap-2">
      <!-- Left: Scope Deck + Board/List tabs + ambient jumps -->
      <div class="flex items-center gap-1.5 shrink-0">
        <KanbanScopeDeck :workstreams-enabled="workstreamsEnabled" />

        <UTabs
          v-if="!isDedicatedView"
          :model-value="viewMode"
          :items="viewTabItems"
          :content="false"
          variant="link"
          color="primary"
          size="xs"
          aria-label="Board view mode"
          class="min-w-0"
          :ui="{ list: 'border-b-0', trigger: 'px-2 py-1 gap-1' }"
          data-kanban-view-tabs
          @update:model-value="(v) => emit('update:view-mode', v as KanbanViewMode)"
        />

        <!-- Quiet ambient jump pills when viewing All Work -->
        <template v-if="kanban.activeScope === 'all'">
          <UButton
            v-if="kanban.liveCards.length > 0"
            size="xs"
            variant="ghost"
            color="neutral"
            icon="i-lucide-activity"
            :label="`${kanban.liveCards.length} live`"
            class="shrink-0 text-muted hover:text-highlighted"
            data-kanban-ambient-live
            @click="kanban.setActiveScope('live')"
          />
          <UButton
            v-if="showTriageJump"
            size="xs"
            variant="ghost"
            color="warning"
            icon="i-lucide-inbox"
            :label="`${kanban.triageCards.length} triage`"
            class="shrink-0"
            data-kanban-ambient-triage
            @click="kanban.setActiveScope('triage')"
          />
        </template>
      </div>

      <!-- Center: Search + compact multi-facet Filter popover -->
      <div
        v-if="!isDedicatedView"
        class="flex min-w-0 flex-1 items-center justify-center gap-1.5"
      >
        <UInput
          ref="filterInput"
          v-model="text"
          aria-label="Filter cards"
          size="xs"
          icon="i-lucide-search"
          placeholder="Filter by title, ID, label…"
          class="w-full min-w-32 max-w-64"
          :ui="{ trailing: 'gap-1' }"
          @keydown.esc.stop="onFilterEscape"
        >
          <template
            v-if="kanban.boardFilterActive"
            #trailing
          >
            <span class="type-micro text-muted tabular-nums">{{ shown }}/{{ cards.length }}</span>
            <UButton
              v-if="text"
              icon="i-lucide-x"
              size="xs"
              variant="link"
              color="neutral"
              aria-label="Clear search"
              @click="setText('')"
            />
          </template>
        </UInput>

        <KanbanFilterPopover
          :cards="cards"
          :workstreams-enabled="workstreamsEnabled"
        />
      </div>
    </div>

    <template #actions>
      <KanbanPropertiesPopover
        v-if="!isDedicatedView"
        :view-mode="viewMode"
        :card-properties="cardProperties"
        :board-group-by="boardGroupBy"
        :list-group-by="listGroupBy"
        :workstreams-enabled="workstreamsEnabled"
        @update:card-properties="emit('update:card-properties', $event)"
        @update:board-group-by="emit('update:board-group-by', $event)"
        @update:list-group-by="emit('update:list-group-by', $event)"
      />
      <UDropdownMenu
        v-if="!isDedicatedView && viewMode === 'board'"
        :items="columnItems"
        :content="{ align: 'end' }"
        :ui="{ content: 'w-48' }"
      >
        <IconButton
          label="Show or hide columns"
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-columns-3"
          trailing-icon="i-lucide-chevron-down"
        >
          <UBadge
            v-if="hiddenColumnIds.length"
            :label="String(hiddenColumnIds.length)"
            variant="soft"
            color="neutral"
            size="sm"
          />
        </IconButton>
      </UDropdownMenu>
      <IconButton
        label="Refresh board"
        size="xs"
        variant="ghost"
        color="neutral"
        icon="i-lucide-refresh-cw"
        :loading="refreshing"
        @click="emit('refresh')"
      />
    </template>
  </PanelHeader>
</template>

<script setup lang="ts">
import IconButton from '@renderer/components/shared/IconButton.vue'
import { computed, nextTick, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import type { DropdownMenuItem, TabsItem } from '@nuxt/ui'
import PanelHeader from '../_shared/PanelHeader.vue'
import KanbanScopeDeck from './KanbanScopeDeck.vue'
import KanbanFilterPopover from './KanbanFilterPopover.vue'
import KanbanPropertiesPopover from './KanbanPropertiesPopover.vue'
import type {
  KanbanBoardGroupBy,
  KanbanCard,
  KanbanCardProperties,
  KanbanColumn,
  KanbanListGroupBy,
  KanbanViewMode
} from '@shared/kanban'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'

const props = withDefaults(
  defineProps<{
    /** Unfiltered board cards in the current scope (for facet options and total count). */
    cards: KanbanCard[]
    /** How many of `cards` the filter lets through. */
    shown: number
    cardProperties: KanbanCardProperties
    boardGroupBy?: KanbanBoardGroupBy
    listGroupBy?: KanbanListGroupBy
    columns: KanbanColumn[]
    hiddenColumnIds: string[]
    viewMode?: KanbanViewMode
    workstreamsEnabled?: boolean
    refreshing?: boolean
  }>(),
  {
    boardGroupBy: 'none',
    listGroupBy: 'status',
    viewMode: 'board',
    workstreamsEnabled: false,
    refreshing: false
  }
)

const emit = defineEmits<{
  'update:card-properties': [value: KanbanCardProperties]
  'update:board-group-by': [value: KanbanBoardGroupBy]
  'update:list-group-by': [value: KanbanListGroupBy]
  'update:view-mode': [value: KanbanViewMode]
  'toggle-column': [columnId: string]
  refresh: []
}>()

const kanban = useKanbanStore()
const settingsStore = useSettingsStore()

const isDedicatedView = computed(
  () => kanban.activeScope === 'triage' || kanban.activeScope === 'workstreams'
)

const showTriageJump = computed(
  () => Boolean(settingsStore.get('kanban.showTriageSection')) && kanban.triageCards.length > 0
)

const viewTabItems: TabsItem[] = [
  { label: 'Board', value: 'board', icon: 'i-lucide-columns-3' },
  { label: 'List', value: 'list', icon: 'i-lucide-list' }
]

// ── Board filter text ─────────────────────────────────────────────────────
const TEXT_DEBOUNCE_MS = 120
const text = ref(kanban.boardFilter.text)
const filterInput = useTemplateRef<{ inputRef?: HTMLInputElement }>('filterInput')
let textTimer: ReturnType<typeof setTimeout> | undefined

watch(text, (value) => {
  clearTimeout(textTimer)
  textTimer = setTimeout(() => kanban.setBoardFilter({ text: value }), TEXT_DEBOUNCE_MS)
})

watch(
  () => kanban.boardFilter.text,
  (value) => {
    if (value !== text.value) text.value = value
  }
)

watch(
  () => kanban.filterFocusPending,
  async (pending) => {
    if (!pending) return
    kanban.filterFocusPending = false
    if (isDedicatedView.value) {
      kanban.setActiveScope('all')
    }
    await nextTick()
    focusFilter()
  },
  { immediate: true }
)

onUnmounted(() => clearTimeout(textTimer))

function setText(value: string): void {
  clearTimeout(textTimer)
  text.value = value
  kanban.setBoardFilter({ text: value })
}

function onFilterEscape(e: KeyboardEvent): void {
  if (text.value) setText('')
  else (e.target as HTMLElement).blur()
}

function focusFilter(): void {
  filterInput.value?.inputRef?.focus()
}

defineExpose({ focusFilter })

const columnItems = computed<DropdownMenuItem[]>(() => [
  { label: 'Columns', type: 'label' },
  ...props.columns.map((c): DropdownMenuItem => ({
    label: c.title,
    type: 'checkbox',
    checked: !props.hiddenColumnIds.includes(c.id),
    onUpdateChecked: () => emit('toggle-column', c.id),
    onSelect: (e: Event) => e.preventDefault()
  }))
])
</script>
