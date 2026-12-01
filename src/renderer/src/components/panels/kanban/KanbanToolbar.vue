<template>
  <PanelHeader>
    <div class="flex min-w-0 flex-1 items-center gap-2">
      <UInput
        ref="filterInput"
        v-model="text"
        aria-label="Filter cards"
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
        <UTooltip text="Filter by work state, readiness, recency or card fields">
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
      <!-- The name starts with the visible text (WCAG 2.5.3 label in name). -->
      <USelectMenu
        v-if="labelOptions.length"
        :aria-label="`${labelsText} — filter by label`"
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
        {{ labelsText }}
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
    </div>
    <template #actions>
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
        <IconButton
          label="Card density"
          size="xs"
          variant="ghost"
          color="neutral"
          :icon="activeDensity.icon"
          trailing-icon="i-lucide-chevron-down"
        />
      </UDropdownMenu>
      <UDropdownMenu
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
import type { DropdownMenuItem } from '@nuxt/ui'
import PanelHeader from '../_shared/PanelHeader.vue'
import type {
  KanbanBoardFilter,
  KanbanCard,
  KanbanCardReadiness,
  KanbanCardRecency,
  KanbanCardWorkState,
  KanbanCardDensity,
  KanbanColumn,
  KanbanPriority,
  KanbanViewMode
} from '@shared/kanban'
import { KANBAN_CARD_DENSITIES, KANBAN_FILTER_UNSET } from '@shared/kanban'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { effortOptionLabel, priorityMeta } from '@renderer/composables/useKanbanCardFields'
import { CARD_WORKTREE_BADGE } from '@renderer/composables/useCardWorktree'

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
const labelsText = computed(() =>
  selectedLabels.value.length ? `Labels · ${selectedLabels.value.length}` : 'Labels'
)
/** Facets picked in the Filter menu; labels count on their own control. */
const menuFacetCount = computed(() => kanban.boardFacetCount - selectedLabels.value.length)

/** Every label on the unfiltered board, plus any still selected after its last card lost it. */
const labelOptions = computed(() => {
  const labels = new Set<string>(selectedLabels.value)
  for (const c of props.cards) for (const l of c.labels) labels.add(l)
  return [...labels].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
})

/** The "no value" choice, offered only when some card leaves the field unset. */
const UNSET_OPTION = { value: KANBAN_FILTER_UNSET, label: 'None', icon: 'i-lucide-circle-dashed' }

// State facets have fixed choices; they describe the card, not a field on it.
const WORK_OPTIONS: { value: KanbanCardWorkState; label: string; icon: string }[] = [
  { value: 'unbound', label: 'Not started', icon: 'i-lucide-circle' },
  ...(['bound', 'running', 'merge-ready'] as const).map((state) => ({
    value: state,
    label: CARD_WORKTREE_BADGE[state].label,
    icon: CARD_WORKTREE_BADGE[state].icon
  }))
]
const READINESS_OPTIONS: { value: KanbanCardReadiness; label: string; icon: string }[] = [
  { value: 'ready', label: 'Ready to start', icon: 'i-lucide-circle-play' },
  { value: 'blocked', label: 'Blocked by a dependency', icon: 'i-lucide-octagon-pause' }
]
const UPDATED_OPTIONS: { value: KanbanCardRecency; label: string; icon: string }[] = [
  { value: 'today', label: 'Today', icon: 'i-lucide-sun' },
  { value: 'week', label: 'Past 7 days', icon: 'i-lucide-calendar-days' },
  { value: 'stale', label: 'Stale (30+ days)', icon: 'i-lucide-hourglass' }
]

// Field options come from the unfiltered cards, so narrowing one facet never
// empties the choices offered for another.
const facetItems = computed<DropdownMenuItem[][]>(() => {
  const priorities = new Set<KanbanPriority>()
  const agents = new Set<string>()
  const efforts = new Set<string>()
  const workstreams = new Set<string>()
  const unset = { agent: false, effort: false, workstream: false }
  for (const c of props.cards) {
    priorities.add(c.priority)
    if (c.agent) agents.add(c.agent)
    else unset.agent = true
    if (c.effort) efforts.add(c.effort)
    else unset.effort = true
    if (c.workstream) workstreams.add(c.workstream)
    else unset.workstream = true
  }
  // A field facet shows once any card sets it, with "None" when some don't.
  const withUnset = <T,>(options: T[], hasUnset: boolean): (T | typeof UNSET_OPTION)[] =>
    options.length && hasUnset ? [...options, UNSET_OPTION] : options
  const hasCards = props.cards.length > 0
  const stateMenus = hasCards
    ? [
        facetMenu('workStates', 'Work', 'i-lucide-git-branch', WORK_OPTIONS),
        facetMenu('readiness', 'Readiness', 'i-lucide-circle-play', READINESS_OPTIONS),
        facetMenu('updated', 'Updated', 'i-lucide-clock', UPDATED_OPTIONS)
      ]
    : []
  const fieldMenus = [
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
      withUnset(
        [...agents].map((id) => {
          const agent = getAgentById(id)
          return { value: id, label: agent?.label ?? id, icon: agent?.icon ?? 'i-lucide-bot' }
        }),
        unset.agent
      )
    ),
    facetMenu(
      'efforts',
      'Effort',
      'i-lucide-gauge',
      withUnset(
        [...efforts].map((e) => ({ value: e, label: effortOptionLabel(e) })),
        unset.effort
      )
    ),
    settingsStore.get('workstreams.enabled')
      ? facetMenu(
          'workstreams',
          'Workstream',
          'i-lucide-layers',
          withUnset(
            [...workstreams].sort().map((tag) => ({
              value: tag,
              label: kanban.workstreamByTag(tag)?.name ?? tag
            })),
            unset.workstream
          )
        )
      : null
  ]
  const menus = [stateMenus, fieldMenus]
    .map((group) => group.filter((m): m is DropdownMenuItem => m !== null))
    .filter((group) => group.length > 0)
  return [
    ...(menus.length ? menus : [[{ label: 'No cards to filter', disabled: true }]]),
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
  ...props.columns.map((c): DropdownMenuItem => ({
    label: c.title,
    type: 'checkbox',
    checked: !props.hiddenColumnIds.includes(c.id),
    onUpdateChecked: () => emit('toggle-column', c.id),
    // Keep the menu open so several columns can be toggled in one go.
    onSelect: (e: Event) => e.preventDefault()
  }))
])
</script>
