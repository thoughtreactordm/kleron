<template>
  <div
    v-if="chips.length > 0"
    class="flex flex-wrap items-center gap-1.5 border-b border-default bg-elevated/30 px-3 py-1.5 shrink-0"
    data-kanban-active-filter-strip
  >
    <UButton
      v-for="chip in chips"
      :key="chip.id"
      size="xs"
      variant="soft"
      color="neutral"
      trailing-icon="i-tabler-x"
      :aria-label="`Remove ${chip.label} filter`"
      class="h-6 gap-1"
      :data-kanban-filter-chip="chip.id"
      @click="chip.remove()"
    >
      <template #leading>
        <span
          v-if="chip.wsColor !== undefined"
          class="size-2 shrink-0 rounded-full ring-1 ring-inset ring-default"
          :style="workstreamDotStyle(chip.wsColor)"
          aria-hidden="true"
        />
        <UIcon
          v-else-if="chip.icon"
          :name="chip.icon"
          class="size-3 shrink-0 text-muted"
        />
      </template>
      <span class="type-micro text-muted">{{ chip.category }}:</span>
      <span class="type-micro text-highlighted font-medium">{{ chip.label }}</span>
    </UButton>

    <div class="ml-auto flex items-center gap-2 shrink-0">
      <span class="type-micro text-muted tabular-nums"> {{ shown }} / {{ total }} </span>
      <UButton
        size="xs"
        variant="link"
        color="neutral"
        label="Clear all"
        class="px-1"
        data-kanban-clear-filters
        @click="kanban.clearBoardFilter()"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { KanbanBoardFilter, KanbanPriority } from '@shared/kanban'
import { KANBAN_FILTER_UNSET } from '@shared/kanban'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { effortOptionLabel, priorityMeta } from '@renderer/composables/useKanbanCardFields'
import { CARD_WORKTREE_BADGE } from '@renderer/composables/useCardWorktree'
import { workstreamDotStyle } from '@renderer/utils/workstreamColor'

defineProps<{
  shown: number
  total: number
}>()

interface FilterChip {
  id: string
  category: string
  label: string
  icon?: string
  wsColor?: string
  remove: () => void
}

const kanban = useKanbanStore()
const { getAgentById } = useAgentConfig()

type FacetKey = Exclude<keyof KanbanBoardFilter, 'text'>

function removeFromFacet(key: FacetKey, value: string): void {
  const current = kanban.boardFilter[key] as string[]
  kanban.setBoardFilter({ [key]: current.filter((v) => v !== value) })
}

const WORK_LABELS: Record<string, { label: string; icon: string }> = {
  unbound: { label: 'Not started', icon: 'i-tabler-circle' },
  bound: { label: CARD_WORKTREE_BADGE.bound.label, icon: CARD_WORKTREE_BADGE.bound.icon },
  running: { label: CARD_WORKTREE_BADGE.running.label, icon: CARD_WORKTREE_BADGE.running.icon },
  'merge-ready': {
    label: CARD_WORKTREE_BADGE['merge-ready'].label,
    icon: CARD_WORKTREE_BADGE['merge-ready'].icon
  }
}

const READINESS_LABELS: Record<string, { label: string; icon: string }> = {
  ready: { label: 'Ready to start', icon: 'i-tabler-circle-play' },
  blocked: { label: 'Blocked', icon: 'i-tabler-octagon' }
}

const UPDATED_LABELS: Record<string, { label: string; icon: string }> = {
  today: { label: 'Today', icon: 'i-tabler-sun' },
  week: { label: 'Past 7 days', icon: 'i-tabler-calendar-event' },
  stale: { label: 'Stale (30+ days)', icon: 'i-tabler-hourglass' }
}

const chips = computed<FilterChip[]>(() => {
  const f = kanban.boardFilter
  const out: FilterChip[] = []

  const q = f.text.trim()
  if (q) {
    out.push({
      id: `text:${q}`,
      category: 'Search',
      label: `“${q}”`,
      icon: 'i-tabler-search',
      remove: () => kanban.setBoardFilter({ text: '' })
    })
  }

  for (const state of f.workStates) {
    const meta = WORK_LABELS[state] ?? { label: state, icon: 'i-tabler-git-branch' }
    out.push({
      id: `work:${state}`,
      category: 'Work',
      label: meta.label,
      icon: meta.icon,
      remove: () => removeFromFacet('workStates', state)
    })
  }

  for (const r of f.readiness) {
    const meta = READINESS_LABELS[r] ?? { label: r, icon: 'i-tabler-circle-play' }
    out.push({
      id: `readiness:${r}`,
      category: 'Readiness',
      label: meta.label,
      icon: meta.icon,
      remove: () => removeFromFacet('readiness', r)
    })
  }

  for (const u of f.updated) {
    const meta = UPDATED_LABELS[u] ?? { label: u, icon: 'i-tabler-clock' }
    out.push({
      id: `updated:${u}`,
      category: 'Updated',
      label: meta.label,
      icon: meta.icon,
      remove: () => removeFromFacet('updated', u)
    })
  }

  for (const p of f.priorities) {
    const meta = priorityMeta(p as KanbanPriority)
    out.push({
      id: `priority:${p}`,
      category: 'Priority',
      label: meta.label,
      icon: meta.icon,
      remove: () => removeFromFacet('priorities', p)
    })
  }

  for (const e of f.efforts) {
    out.push({
      id: `effort:${e}`,
      category: 'Effort',
      label: e === KANBAN_FILTER_UNSET ? 'None' : effortOptionLabel(e),
      icon: 'i-tabler-gauge',
      remove: () => removeFromFacet('efforts', e)
    })
  }

  for (const tag of f.workstreams) {
    if (tag === KANBAN_FILTER_UNSET) {
      out.push({
        id: `ws:${tag}`,
        category: 'Workstream',
        label: 'None',
        icon: 'i-tabler-circle-dashed',
        remove: () => removeFromFacet('workstreams', tag)
      })
    } else {
      const ws = kanban.workstreamByTag(tag)
      out.push({
        id: `ws:${tag}`,
        category: 'Workstream',
        label: ws ? `${ws.tag} · ${ws.name}` : tag,
        wsColor: ws?.color ?? '',
        remove: () => removeFromFacet('workstreams', tag)
      })
    }
  }

  for (const id of f.agents) {
    const agent = id === KANBAN_FILTER_UNSET ? null : getAgentById(id)
    out.push({
      id: `agent:${id}`,
      category: 'Agent',
      label: id === KANBAN_FILTER_UNSET ? 'None' : (agent?.label ?? id),
      icon:
        id === KANBAN_FILTER_UNSET ? 'i-tabler-circle-dashed' : (agent?.icon ?? 'i-tabler-robot'),
      remove: () => removeFromFacet('agents', id)
    })
  }

  for (const l of f.labels) {
    out.push({
      id: `label:${l}`,
      category: 'Label',
      label: l,
      icon: 'i-tabler-tag',
      remove: () => removeFromFacet('labels', l)
    })
  }

  return out
})
</script>
