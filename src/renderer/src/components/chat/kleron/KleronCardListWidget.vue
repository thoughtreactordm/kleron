<template>
  <div class="flex flex-col gap-1">
    <div
      v-for="group in groups"
      :key="group.status"
    >
      <div
        v-if="group.status"
        class="flex items-center gap-1.5 px-1 pb-0.5"
      >
        <UIcon
          :name="group.icon"
          :class="['size-3.5 shrink-0', group.color]"
        />
        <span class="type-section-label text-muted">{{ group.title }}</span>
        <span class="type-micro text-dimmed">{{ group.total }}</span>
      </div>
      <UButton
        v-for="row in group.rows"
        :key="row.taskId"
        variant="ghost"
        color="neutral"
        size="xs"
        block
        :disabled="row.deleted"
        :ui="{ base: 'justify-start gap-1.5 px-1' }"
        @click="openInBoard(row.taskId)"
      >
        <UIcon
          v-if="row.priorityIcon"
          :name="row.priorityIcon"
          :class="['size-3.5 shrink-0', row.priorityColor]"
        />
        <span
          v-else
          class="size-3.5 shrink-0"
        />
        <span
          class="type-item-title min-w-0 flex-1 truncate text-left"
          :class="row.deleted ? 'text-dimmed line-through' : 'text-default'"
        >
          {{ row.title }}
        </span>
        <UBadge
          v-if="row.workstream"
          :label="row.workstream.label"
          :color="row.workstream.color"
          variant="subtle"
          size="sm"
          class="shrink-0 tabular-nums"
        />
      </UButton>
    </div>

    <KleronListFooter
      v-model:expanded="expanded"
      :hidden-count="hiddenCount"
      :clipped="spec.clipped"
      noun="cards"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * `list_cards` / `get_board` result: rows grouped by column, the first few
 * shown with the rest one click away. Rows read the live board, falling back
 * to the payload (clipped rows have only their id).
 */
import { computed, onMounted, ref } from 'vue'
import type { WidgetSpec } from '@renderer/utils/kleronToolWidget'
import KleronListFooter from './KleronListFooter.vue'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useKanbanCardActions } from '@renderer/composables/useKanbanCardActions'
import {
  kanbanPriorityColor,
  kanbanPriorityIcon,
  kanbanStatusMeta
} from '@renderer/utils/kanbanMeta'
import { workstreamBadgeColor } from '@renderer/utils/workstreamColor'

const props = defineProps<{
  spec: Extract<WidgetSpec, { kind: 'card-list' }>
}>()

const PREVIEW_ROWS = 5

const kanban = useKanbanStore()
const settingsStore = useSettingsStore()
const { openInBoard } = useKanbanCardActions()

onMounted(() => void kanban.ensureLoaded())

const expanded = ref(false)

/** Rows hydrated from the board, in column order, then result order. */
const rows = computed(() => {
  const showWorkstreams = settingsStore.get('workstreams.enabled')
  const rank = new Map(kanban.columns.map((c, i) => [c.id, i]))
  const hydrated = props.spec.rows.map((row, index) => {
    const live = kanban.cardByTaskId(row.taskId)
    const snap = row.snapshot
    const priority = live?.priority ?? snap?.priority ?? 'none'
    const tag = live?.workstream ?? snap?.workstream
    const ws = showWorkstreams && tag ? kanban.workstreamByTag(tag) : undefined
    return {
      taskId: row.taskId,
      index,
      title: live?.title ?? snap?.title ?? row.taskId,
      status: live?.status ?? snap?.status ?? '',
      priorityIcon: kanbanPriorityIcon(priority),
      priorityColor: kanbanPriorityColor(priority),
      workstream:
        showWorkstreams && tag
          ? { label: live?.workstreamId ?? tag, color: workstreamBadgeColor(ws?.color) }
          : null,
      // Gone from a loaded board; unknown while it loads.
      deleted: !!kanban.board && !live
    }
  })
  const rankOf = (status: string): number => rank.get(status) ?? rank.size
  return hydrated.sort((a, b) => rankOf(a.status) - rankOf(b.status) || a.index - b.index)
})

const hiddenCount = computed(() =>
  expanded.value ? 0 : Math.max(0, rows.value.length - PREVIEW_ROWS)
)

const groups = computed(() => {
  const totals = new Map<string, number>()
  for (const row of rows.value) totals.set(row.status, (totals.get(row.status) ?? 0) + 1)
  const visible = expanded.value ? rows.value : rows.value.slice(0, PREVIEW_ROWS)
  const out: {
    status: string
    title: string
    icon: string
    color: string
    total: number
    rows: typeof visible
  }[] = []
  for (const row of visible) {
    let group = out.at(-1)
    if (group?.status !== row.status) {
      group = {
        status: row.status,
        title: kanban.columnTitle(row.status),
        ...kanbanStatusMeta(row.status),
        total: totals.get(row.status) ?? 0,
        rows: []
      }
      out.push(group)
    }
    group.rows.push(row)
  }
  return out
})
</script>
