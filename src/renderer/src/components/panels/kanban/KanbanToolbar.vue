<template>
  <div class="flex items-center gap-2 px-3 py-2 border-b border-default shrink-0">
    <UInput
      ref="filterInput"
      v-model="text"
      size="sm"
      icon="i-lucide-search"
      placeholder="Filter by title, ID, label…"
      class="flex-1 max-w-72"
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
    <UDropdownMenu
      :items="facetItems"
      :content="{ align: 'start' }"
      :ui="{ content: 'w-52' }"
    >
      <UTooltip text="Filter by priority, agent or workstream">
        <UButton
          size="xs"
          :variant="menuFacetCount ? 'soft' : 'ghost'"
          :color="menuFacetCount ? 'primary' : 'neutral'"
          icon="i-lucide-list-filter"
          :label="menuFacetCount ? `Filter · ${menuFacetCount}` : 'Filter'"
          trailing-icon="i-lucide-chevron-down"
        />
      </UTooltip>
    </UDropdownMenu>
    <!-- Labels are an open-ended list, so they get a typeahead like the card
         editor's label picker rather than a submenu. -->
    <USelectMenu
      v-if="labelOptions.length"
      :model-value="kanban.boardFilter.labels"
      :items="labelOptions"
      multiple
      size="xs"
      :variant="selectedLabels.length ? 'soft' : 'ghost'"
      :color="selectedLabels.length ? 'primary' : 'neutral'"
      icon="i-lucide-tag"
      :search-input="{ placeholder: 'Filter labels…' }"
      :ui="{ base: 'w-auto', content: 'min-w-52' }"
      @update:model-value="(labels: string[]) => kanban.setBoardFilter({ labels })"
    >
      {{ selectedLabels.length ? `Labels · ${selectedLabels.length}` : 'Labels' }}
    </USelectMenu>
    <UFieldGroup
      v-if="workstreamsEnabled"
      size="xs"
    >
      <UButton
        :variant="viewMode === 'board' ? 'subtle' : 'outline'"
        :color="viewMode === 'board' ? 'primary' : 'neutral'"
        icon="i-lucide-columns-3"
        label="Board"
        @click="emit('update:view-mode', 'board')"
      />
      <UButton
        :variant="viewMode === 'streams' ? 'subtle' : 'outline'"
        :color="viewMode === 'streams' ? 'primary' : 'neutral'"
        icon="i-lucide-table-properties"
        label="Streams"
        @click="emit('update:view-mode', 'streams')"
      />
    </UFieldGroup>
    <div class="flex items-center gap-0.5 ml-auto">
      <UButton
        v-if="kanban.hasCardSelection && kanban.selectedCount > 1"
        size="xs"
        variant="soft"
        color="error"
        icon="i-lucide-trash-2"
        :label="`Delete ${kanban.selectedCount}`"
        class="mr-1"
        @click="emit('delete-selected')"
      />
      <UTooltip
        v-if="workstreamsEnabled"
        text="Manage workstreams"
      >
        <UButton
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-layers"
          label="Manage Workstreams"
          @click="emit('manage-workstreams')"
        />
      </UTooltip>
      <UDropdownMenu
        :items="densityItems"
        :content="{ align: 'end' }"
      >
        <UTooltip text="Card density">
          <UButton
            size="xs"
            variant="ghost"
            color="neutral"
            :icon="activeDensity.icon"
            trailing-icon="i-lucide-chevron-down"
          />
        </UTooltip>
      </UDropdownMenu>
      <UDropdownMenu
        :items="columnItems"
        :content="{ align: 'end' }"
        :ui="{ content: 'w-48' }"
      >
        <UTooltip text="Show or hide columns">
          <UButton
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
          </UButton>
        </UTooltip>
      </UDropdownMenu>
      <UTooltip text="Refresh board">
        <UButton
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-refresh-cw"
          :loading="refreshing"
          @click="emit('refresh')"
        />
      </UTooltip>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import type {
  KanbanBoardFilter,
  KanbanCard,
  KanbanCardDensity,
  KanbanColumn,
  KanbanPriority,
  KanbanViewMode
} from '@shared/kanban'
import { KANBAN_CARD_DENSITIES } from '@shared/kanban'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { priorityMeta } from '@renderer/composables/useKanbanCardFields'

const props = withDefaults(
  defineProps<{
    /** Every board card (triage excluded) before filtering: facet options and the count. */
    cards: KanbanCard[]
    /** How many of `cards` the filter lets through. */
    shown: number
    density: KanbanCardDensity
    columns: KanbanColumn[]
    hiddenColumnIds: string[]
    viewMode?: KanbanViewMode
    workstreamsEnabled?: boolean
    refreshing?: boolean
  }>(),
  {
    viewMode: 'board',
    workstreamsEnabled: false,
    refreshing: false
  }
)

const emit = defineEmits<{
  'update:density': [value: KanbanCardDensity]
  'update:view-mode': [value: KanbanViewMode]
  'toggle-column': [columnId: string]
  'manage-workstreams': []
  refresh: []
  'delete-selected': []
}>()

const kanban = useKanbanStore()
const settingsStore = useSettingsStore()
const { getAgentById } = useAgentConfig()

// ── Board filter ──────────────────────────────────────────────────────────
// The box is local so typing stays instant; the store (and the board behind
// it) takes the text once typing pauses.
const TEXT_DEBOUNCE_MS = 120
const text = ref(kanban.boardFilter.text)
const filterInput = useTemplateRef<{ inputRef?: HTMLInputElement }>('filterInput')
let textTimer: ReturnType<typeof setTimeout> | undefined

watch(text, (value) => {
  clearTimeout(textTimer)
  textTimer = setTimeout(() => kanban.setBoardFilter({ text: value }), TEXT_DEBOUNCE_MS)
})
// Cleared from elsewhere (Clear filters, project switch): follow it.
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

type FacetKey = Exclude<keyof KanbanBoardFilter, 'text'>

function toggleFacet(key: FacetKey, value: string): void {
  const current = kanban.boardFilter[key] as string[]
  const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value]
  kanban.setBoardFilter({ [key]: next })
}

/** Checkbox submenu for one facet; null when no card carries a value for it. */
function facetMenu(
  key: FacetKey,
  label: string,
  icon: string,
  options: { value: string; label: string; icon?: string }[]
): DropdownMenuItem | null {
  if (!options.length) return null
  const selected = kanban.boardFilter[key] as string[]
  return {
    label: selected.length ? `${label} · ${selected.length}` : label,
    icon,
    children: options.map((o) => ({
      label: o.label,
      icon: o.icon,
      type: 'checkbox' as const,
      checked: selected.includes(o.value),
      onUpdateChecked: () => toggleFacet(key, o.value),
      // Keep the menu open so several values can be picked in one go.
      onSelect: (e: Event) => e.preventDefault()
    }))
  }
}

const PRIORITY_ORDER: KanbanPriority[] = ['urgent', 'high', 'medium', 'low', 'none']

const selectedLabels = computed(() => kanban.boardFilter.labels)
/** Facets picked in the Filter menu; labels count on their own control. */
const menuFacetCount = computed(() => kanban.boardFacetCount - selectedLabels.value.length)

/** Every label on the unfiltered board, plus any still selected after its last card lost it. */
const labelOptions = computed(() => {
  const labels = new Set<string>(selectedLabels.value)
  for (const c of props.cards) for (const l of c.labels) labels.add(l)
  return [...labels].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
})

// Options come from the unfiltered cards, so narrowing one facet never empties
// the choices offered for another.
const facetItems = computed<DropdownMenuItem[][]>(() => {
  const priorities = new Set<KanbanPriority>()
  const agents = new Set<string>()
  const workstreams = new Set<string>()
  for (const c of props.cards) {
    priorities.add(c.priority)
    if (c.agent) agents.add(c.agent)
    if (c.workstream) workstreams.add(c.workstream)
  }
  const menus = [
    facetMenu(
      'priorities',
      'Priority',
      'i-lucide-flag',
      PRIORITY_ORDER.filter((p) => priorities.has(p)).map((p) => ({
        value: p,
        label: priorityMeta(p).label,
        icon: priorityMeta(p).icon
      }))
    ),
    facetMenu(
      'agents',
      'Agent',
      'i-lucide-bot',
      [...agents].map((id) => {
        const agent = getAgentById(id)
        return { value: id, label: agent?.label ?? id, icon: agent?.icon ?? 'i-lucide-bot' }
      })
    ),
    settingsStore.get('workstreams.enabled')
      ? facetMenu(
          'workstreams',
          'Workstream',
          'i-lucide-layers',
          [...workstreams].sort().map((tag) => ({
            value: tag,
            label: kanban.workstreamByTag(tag)?.name ?? tag
          }))
        )
      : null
  ].filter((m): m is DropdownMenuItem => m !== null)
  return [
    menus.length ? menus : [{ label: 'No cards to filter', disabled: true }],
    [
      {
        label: 'Clear filters',
        icon: 'i-lucide-filter-x',
        disabled: !kanban.boardFilterActive,
        onSelect: () => kanban.clearBoardFilter()
      }
    ]
  ]
})

const DENSITY_META: Record<KanbanCardDensity, { label: string; icon: string }> = {
  compact: { label: 'Compact', icon: 'i-lucide-rows-4' },
  comfortable: { label: 'Comfortable', icon: 'i-lucide-rows-3' },
  detailed: { label: 'Detailed', icon: 'i-lucide-rows-2' }
}

const activeDensity = computed(() => DENSITY_META[props.density])

const densityItems = computed<DropdownMenuItem[]>(() =>
  KANBAN_CARD_DENSITIES.map((d) => ({
    label: DENSITY_META[d].label,
    icon: DENSITY_META[d].icon,
    trailingIcon: d === props.density ? 'i-lucide-check' : undefined,
    onSelect: () => emit('update:density', d)
  }))
)

// Checkbox items keep the menu open on toggle; `checked` reflects visibility, so
// unchecking hides the column. Header label sits above the list.
const columnItems = computed<DropdownMenuItem[]>(() => [
  { label: 'Columns', type: 'label' },
  ...props.columns.map(
    (c): DropdownMenuItem => ({
      label: c.title,
      type: 'checkbox',
      checked: !props.hiddenColumnIds.includes(c.id),
      onUpdateChecked: () => emit('toggle-column', c.id),
      // Keep the menu open so several columns can be toggled in one go.
      onSelect: (e: Event) => e.preventDefault()
    })
  )
])
</script>
