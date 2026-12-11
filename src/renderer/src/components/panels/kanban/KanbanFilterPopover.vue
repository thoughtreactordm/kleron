<template>
  <UPopover
    v-model:open="open"
    :modal="false"
    :content="{
      align: 'start',
      side: 'bottom',
      sideOffset: TAB_JOIN_GAP
    }"
    :ui="{ content: contentClass }"
  >
    <UButton
      ref="trigger"
      size="xs"
      :variant="kanban.boardFacetCount ? 'soft' : 'ghost'"
      :color="kanban.boardFacetCount ? 'primary' : 'neutral'"
      icon="i-lucide-list-filter"
      :label="kanban.boardFacetCount ? `Filter · ${kanban.boardFacetCount}` : 'Filter'"
      trailing-icon="i-lucide-chevron-down"
      :class="triggerClass"
      data-kanban-filter-trigger
    />

    <template #content>
      <TabJoinSeam :join="join" />
      <div class="w-80 flex flex-col">
        <div class="max-h-96 overflow-y-auto p-3 space-y-3">
          <p
            v-if="cards.length === 0 && kanban.boardFacetCount === 0"
            class="type-supporting text-muted py-3 text-center"
          >
            No cards to filter
          </p>

          <template v-else>
            <!-- Work state -->
            <div class="space-y-1.5">
              <span class="type-section-label text-muted">Work state</span>
              <div class="flex flex-wrap gap-1">
                <UButton
                  v-for="opt in WORK_OPTIONS"
                  :key="opt.value"
                  size="xs"
                  :icon="opt.icon"
                  :label="opt.label"
                  :variant="isSelected('workStates', opt.value) ? 'soft' : 'outline'"
                  :color="isSelected('workStates', opt.value) ? 'primary' : 'neutral'"
                  :aria-pressed="isSelected('workStates', opt.value)"
                  @click="toggleFacet('workStates', opt.value)"
                />
              </div>
            </div>

            <!-- Readiness -->
            <div class="space-y-1.5">
              <span class="type-section-label text-muted">Readiness</span>
              <div class="flex flex-wrap gap-1">
                <UButton
                  v-for="opt in READINESS_OPTIONS"
                  :key="opt.value"
                  size="xs"
                  :icon="opt.icon"
                  :label="opt.label"
                  :variant="isSelected('readiness', opt.value) ? 'soft' : 'outline'"
                  :color="isSelected('readiness', opt.value) ? 'primary' : 'neutral'"
                  :aria-pressed="isSelected('readiness', opt.value)"
                  @click="toggleFacet('readiness', opt.value)"
                />
              </div>
            </div>

            <!-- Updated -->
            <div class="space-y-1.5">
              <span class="type-section-label text-muted">Updated</span>
              <div class="flex flex-wrap gap-1">
                <UButton
                  v-for="opt in UPDATED_OPTIONS"
                  :key="opt.value"
                  size="xs"
                  :icon="opt.icon"
                  :label="opt.label"
                  :variant="isSelected('updated', opt.value) ? 'soft' : 'outline'"
                  :color="isSelected('updated', opt.value) ? 'primary' : 'neutral'"
                  :aria-pressed="isSelected('updated', opt.value)"
                  @click="toggleFacet('updated', opt.value)"
                />
              </div>
            </div>

            <!-- Priority -->
            <div
              v-if="priorityOptions.length"
              class="space-y-1.5"
            >
              <span class="type-section-label text-muted">Priority</span>
              <div class="flex flex-wrap gap-1">
                <UButton
                  v-for="opt in priorityOptions"
                  :key="opt.value"
                  size="xs"
                  :icon="opt.icon"
                  :label="opt.label"
                  :variant="isSelected('priorities', opt.value) ? 'soft' : 'outline'"
                  :color="isSelected('priorities', opt.value) ? 'primary' : 'neutral'"
                  :aria-pressed="isSelected('priorities', opt.value)"
                  @click="toggleFacet('priorities', opt.value)"
                />
              </div>
            </div>

            <!-- Effort -->
            <div
              v-if="effortOptions.length"
              class="space-y-1.5"
            >
              <span class="type-section-label text-muted">Effort</span>
              <div class="flex flex-wrap gap-1">
                <UButton
                  v-for="opt in effortOptions"
                  :key="opt.value"
                  size="xs"
                  :icon="opt.icon"
                  :label="opt.label"
                  :variant="isSelected('efforts', opt.value) ? 'soft' : 'outline'"
                  :color="isSelected('efforts', opt.value) ? 'primary' : 'neutral'"
                  :aria-pressed="isSelected('efforts', opt.value)"
                  @click="toggleFacet('efforts', opt.value)"
                />
              </div>
            </div>

            <!-- Workstream (hidden when already scoped to a single workstream) -->
            <div
              v-if="workstreamsEnabled && !singleWorkstreamScoped && workstreamFilterOptions.length"
              class="space-y-1.5"
            >
              <span class="type-section-label text-muted">Workstream</span>
              <USelectMenu
                aria-label="Filter by workstream"
                :model-value="kanban.boardFilter.workstreams"
                :items="workstreamFilterOptions"
                value-key="value"
                :filter-fields="['label', 'description', 'value']"
                multiple
                size="xs"
                icon="i-lucide-layers"
                placeholder="Any workstream"
                :search-input="{ placeholder: 'Search workstreams…' }"
                :ui="{ content: 'min-w-64', viewport: 'max-h-52' }"
                class="w-full"
                @update:model-value="
                  (workstreams: string[]) => kanban.setBoardFilter({ workstreams })
                "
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
              </USelectMenu>
            </div>

            <!-- Agent -->
            <div
              v-if="agentFilterOptions.length"
              class="space-y-1.5"
            >
              <span class="type-section-label text-muted">Agent</span>
              <USelectMenu
                aria-label="Filter by agent"
                :model-value="kanban.boardFilter.agents"
                :items="agentFilterOptions"
                value-key="value"
                :filter-fields="['label', 'description', 'value']"
                multiple
                size="xs"
                icon="i-lucide-bot"
                placeholder="Any agent"
                :search-input="{ placeholder: 'Search agents…' }"
                :ui="{ content: 'min-w-64', viewport: 'max-h-52' }"
                class="w-full"
                @update:model-value="(agents: string[]) => kanban.setBoardFilter({ agents })"
              />
            </div>

            <!-- Labels -->
            <div
              v-if="labelOptions.length"
              class="space-y-1.5"
            >
              <span class="type-section-label text-muted">Labels</span>
              <USelectMenu
                aria-label="Filter by label"
                :model-value="kanban.boardFilter.labels"
                :items="labelOptions"
                value-key="value"
                :filter-fields="['label', 'description']"
                multiple
                size="xs"
                icon="i-lucide-tag"
                placeholder="Any label"
                :search-input="{ placeholder: 'Search labels…' }"
                :ui="{ content: 'min-w-52', viewport: 'max-h-52' }"
                class="w-full"
                @update:model-value="(labels: string[]) => kanban.setBoardFilter({ labels })"
              />
            </div>
          </template>
        </div>

        <!-- Footer -->
        <div class="flex items-center justify-between gap-2 border-t border-default px-3 py-2">
          <span class="type-micro text-muted tabular-nums">
            {{
              kanban.boardFacetCount
                ? `${kanban.boardFacetCount} active ${kanban.boardFacetCount === 1 ? 'filter' : 'filters'}`
                : 'No active filters'
            }}
          </span>
          <UButton
            size="xs"
            variant="ghost"
            color="neutral"
            icon="i-lucide-filter-x"
            label="Clear all"
            :disabled="!kanban.boardFilterActive"
            @click="kanban.clearBoardFilter()"
          />
        </div>
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed, ref, type ComponentPublicInstance } from 'vue'
import type {
  KanbanBoardFilter,
  KanbanCard,
  KanbanCardReadiness,
  KanbanCardRecency,
  KanbanCardWorkState,
  KanbanPriority
} from '@shared/kanban'
import { KANBAN_FILTER_UNSET } from '@shared/kanban'
import { agentBrandLabel } from '@shared/agentBrands'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { effortOptionLabel, priorityMeta } from '@renderer/composables/useKanbanCardFields'
import { CARD_WORKTREE_BADGE } from '@renderer/composables/useCardWorktree'
import { TAB_JOIN_GAP, useTabJoin } from '@renderer/composables/useTabJoin'
import { workstreamDotStyle } from '@renderer/utils/workstreamColor'
import TabJoinSeam from '@renderer/components/layout/TabJoinSeam.vue'

const props = withDefaults(
  defineProps<{
    cards: KanbanCard[]
    workstreamsEnabled?: boolean
  }>(),
  {
    workstreamsEnabled: false
  }
)

const kanban = useKanbanStore()
const { getAgentById } = useAgentConfig()

const open = ref(false)
const trigger = ref<ComponentPublicInstance | null>(null)

const { join, sheetCornerClass, triggerClass } = useTabJoin(
  () => open.value,
  () => (trigger.value?.$el as HTMLElement | null) ?? null,
  () => 'bottom'
)

const contentClass = computed(() => `relative p-0 ${sheetCornerClass.value}`)

const BUILT_IN_SCOPES = new Set(['all', 'live', 'triage', 'workstreams'])
const singleWorkstreamScoped = computed(() => !BUILT_IN_SCOPES.has(kanban.activeScope))

type FacetKey = Exclude<keyof KanbanBoardFilter, 'text'>

function isSelected(key: FacetKey, value: string): boolean {
  return (kanban.boardFilter[key] as string[]).includes(value)
}

function toggleFacet(key: FacetKey, value: string): void {
  const current = kanban.boardFilter[key] as string[]
  const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value]
  kanban.setBoardFilter({ [key]: next })
}

function countLabel(n: number): string {
  return `${n} ${n === 1 ? 'card' : 'cards'}`
}

const PRIORITY_ORDER: KanbanPriority[] = ['urgent', 'high', 'medium', 'low', 'none']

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
  { value: 'blocked', label: 'Blocked', icon: 'i-lucide-octagon-pause' }
]

const UPDATED_OPTIONS: { value: KanbanCardRecency; label: string; icon: string }[] = [
  { value: 'today', label: 'Today', icon: 'i-lucide-sun' },
  { value: 'week', label: 'Past 7 days', icon: 'i-lucide-calendar-days' },
  { value: 'stale', label: 'Stale (30+ days)', icon: 'i-lucide-hourglass' }
]

const priorityOptions = computed(() => {
  const present = new Set<KanbanPriority>(kanban.boardFilter.priorities)
  for (const c of props.cards) present.add(c.priority)
  return PRIORITY_ORDER.filter((p) => present.has(p)).map((p) => ({
    value: p,
    label: priorityMeta(p).label,
    icon: priorityMeta(p).icon
  }))
})

const effortOptions = computed(() => {
  const present = new Set<string>(
    kanban.boardFilter.efforts.filter((e) => e !== KANBAN_FILTER_UNSET)
  )
  let hasUnset = kanban.boardFilter.efforts.includes(KANBAN_FILTER_UNSET)
  for (const c of props.cards) {
    if (c.effort) present.add(c.effort)
    else hasUnset = true
  }
  const items: Array<{ value: string; label: string; icon?: string }> = [...present].map((e) => ({
    value: e,
    label: effortOptionLabel(e)
  }))
  if (items.length > 0 && hasUnset) {
    items.push({ value: KANBAN_FILTER_UNSET, label: 'None', icon: 'i-lucide-circle-dashed' })
  }
  return items
})

const workstreamFilterOptions = computed(() => {
  const counts = new Map<string, number>()
  let unsetCount = 0
  for (const tag of kanban.boardFilter.workstreams) {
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
    (unsetCount > 0 || kanban.boardFilter.workstreams.includes(KANBAN_FILTER_UNSET))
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
  for (const id of kanban.boardFilter.agents) {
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
  if (
    items.length > 0 &&
    (unsetCount > 0 || kanban.boardFilter.agents.includes(KANBAN_FILTER_UNSET))
  ) {
    items.push({
      label: 'None',
      description: countLabel(unsetCount),
      icon: 'i-lucide-circle-dashed',
      value: KANBAN_FILTER_UNSET
    })
  }
  return items
})

const labelOptions = computed(() => {
  const counts = new Map<string, number>()
  for (const l of kanban.boardFilter.labels) counts.set(l, 0)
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
</script>
