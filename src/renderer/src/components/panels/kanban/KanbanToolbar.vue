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
      <!-- Open-ended lists get searchable USelectMenu pills instead of overflowing submenus. -->
      <!-- The name starts with the visible text (WCAG 2.5.3 label in name). -->
      <USelectMenu
        v-if="workstreamsEnabled && workstreamFilterOptions.length"
        :aria-label="`${workstreamsText} — filter by workstream`"
        :model-value="kanban.boardFilter.workstreams"
        :items="workstreamFilterOptions"
        value-key="value"
        :filter-fields="['label', 'description', 'value']"
        multiple
        size="xs"
        :variant="selectedWorkstreams.length ? 'soft' : 'ghost'"
        :color="selectedWorkstreams.length ? 'primary' : 'neutral'"
        icon="i-lucide-layers"
        :search-input="{ placeholder: 'Filter workstreams…' }"
        :ui="{ base: 'w-auto', content: 'min-w-64', viewport: 'max-h-60' }"
        @update:model-value="(workstreams: string[]) => kanban.setBoardFilter({ workstreams })"
      >
        <template #item-leading="{ item }">
          <span
            v-if="item.wsColor"
            class="size-2.5 shrink-0 rounded-full ring-1 ring-inset ring-default"
            :style="workstreamDotStyle(item.wsColor)"
          />
          <UIcon
            v-else-if="item.icon"
            :name="item.icon"
            class="size-3.5 shrink-0 text-dimmed"
          />
        </template>
        {{ workstreamsText }}
      </USelectMenu>
      <USelectMenu
        v-if="agentFilterOptions.length"
        :aria-label="`${agentsText} — filter by agent`"
        :model-value="kanban.boardFilter.agents"
        :items="agentFilterOptions"
        value-key="value"
        :filter-fields="['label', 'description', 'value']"
        multiple
        size="xs"
        :variant="selectedAgents.length ? 'soft' : 'ghost'"
        :color="selectedAgents.length ? 'primary' : 'neutral'"
        icon="i-lucide-bot"
        :search-input="{ placeholder: 'Filter agents…' }"
        :ui="{ base: 'w-auto', content: 'min-w-64', viewport: 'max-h-60' }"
        @update:model-value="(agents: string[]) => kanban.setBoardFilter({ agents })"
      >
        {{ agentsText }}
      </USelectMenu>
      <USelectMenu
        v-if="labelOptions.length"
        :aria-label="`${labelsText} — filter by label`"
        :model-value="kanban.boardFilter.labels"
        :items="labelOptions"
        value-key="value"
        :filter-fields="['label', 'description']"
        multiple
        size="xs"
        :variant="selectedLabels.length ? 'soft' : 'ghost'"
        :color="selectedLabels.length ? 'primary' : 'neutral'"
        icon="i-lucide-tag"
        :search-input="{ placeholder: 'Filter labels…' }"
        :ui="{ base: 'w-auto', content: 'min-w-52', viewport: 'max-h-60' }"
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
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { effortOptionLabel, priorityMeta } from '@renderer/composables/useKanbanCardFields'
import { CARD_WORKTREE_BADGE } from '@renderer/composables/useCardWorktree'
import { workstreamDotStyle } from '@renderer/utils/workstreamColor'
import { agentBrandLabel } from '@shared/agentBrands'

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
const selectedWorkstreams = computed(() => kanban.boardFilter.workstreams)
const workstreamsText = computed(() =>
  selectedWorkstreams.value.length
    ? `Workstream · ${selectedWorkstreams.value.length}`
    : 'Workstream'
)
const selectedAgents = computed(() => kanban.boardFilter.agents)
const agentsText = computed(() =>
  selectedAgents.value.length ? `Agent · ${selectedAgents.value.length}` : 'Agent'
)
/** Facets picked in the Filter menu; pill pickers count on their own controls. */
const menuFacetCount = computed(
  () =>
    kanban.boardFacetCount -
    selectedLabels.value.length -
    selectedWorkstreams.value.length -
    selectedAgents.value.length
)

function countLabel(n: number): string {
  return `${n} ${n === 1 ? 'card' : 'cards'}`
}

/** Every label on the unfiltered board, plus any still selected after its last card lost it. */
const labelOptions = computed(() => {
  const counts = new Map<string, number>()
  for (const l of selectedLabels.value) counts.set(l, 0)
  for (const c of props.cards) {
    for (const l of c.labels) counts.set(l, (counts.get(l) ?? 0) + 1)
  }
  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
    .map(([label, count]) => ({
      label,
      description: countLabel(count),
      value: label
    }))
})

const workstreamFilterOptions = computed(() => {
  const counts = new Map<string, number>()
  let unsetCount = 0
  for (const tag of selectedWorkstreams.value) {
    if (tag !== KANBAN_FILTER_UNSET) counts.set(tag, 0)
  }
  for (const c of props.cards) {
    if (c.workstream) counts.set(c.workstream, (counts.get(c.workstream) ?? 0) + 1)
    else unsetCount++
  }
  const items: Array<{
    label: string
    description?: string
    value: string
    wsColor?: string
    icon?: string
  }> = [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
    .map(([tag, count]) => {
      const ws = kanban.workstreamByTag(tag)
      const meta = [countLabel(count)]
      if (ws?.description) meta.push(ws.description)
      return {
        label: ws ? `${ws.tag} · ${ws.name}` : tag,
        description: meta.join(' · '),
        value: tag,
        wsColor: ws?.color
      }
    })
  if (
    items.length > 0 &&
    (unsetCount > 0 || selectedWorkstreams.value.includes(KANBAN_FILTER_UNSET))
  ) {
    items.push({
      label: 'None',
      description: countLabel(unsetCount),
      value: KANBAN_FILTER_UNSET,
      icon: 'i-lucide-circle-dashed'
    })
  }
  return items
})

const agentFilterOptions = computed(() => {
  const counts = new Map<string, number>()
  let unsetCount = 0
  for (const id of selectedAgents.value) {
    if (id !== KANBAN_FILTER_UNSET) counts.set(id, 0)
  }
  for (const c of props.cards) {
    if (c.agent) counts.set(c.agent, (counts.get(c.agent) ?? 0) + 1)
    else unsetCount++
  }
  const items = [...counts.entries()].map(([id, count]) => {
    const agent = getAgentById(id)
    const meta: string[] = []
    if (agent?.brand) meta.push(agentBrandLabel(agent.brand))
    meta.push(countLabel(count))
    return {
      label: agent?.label ?? id,
      description: meta.join(' · '),
      icon: agent?.icon ?? 'i-lucide-bot',
      value: id
    }
  })
  if (items.length > 0 && (unsetCount > 0 || selectedAgents.value.includes(KANBAN_FILTER_UNSET))) {
    items.push({
      label: 'None',
      description: countLabel(unsetCount),
      icon: 'i-lucide-circle-dashed',
      value: KANBAN_FILTER_UNSET
    })
  }
  return items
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
  const efforts = new Set<string>()
  const unset = { effort: false }
  for (const c of props.cards) {
    priorities.add(c.priority)
    if (c.effort) efforts.add(c.effort)
    else unset.effort = true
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
      'efforts',
      'Effort',
      'i-lucide-gauge',
      withUnset(
        [...efforts].map((e) => ({ value: e, label: effortOptionLabel(e) })),
        unset.effort
      )
    )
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
