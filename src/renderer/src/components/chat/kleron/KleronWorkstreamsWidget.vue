<template>
  <div class="flex flex-col gap-0.5">
    <UButton
      v-for="row in visible"
      :key="row.tag"
      variant="ghost"
      color="neutral"
      size="xs"
      block
      :disabled="row.deleted"
      :ui="{ base: 'justify-start gap-1.5 px-1' }"
      @click="openWorkstream(row.tag)"
    >
      <UBadge
        :label="row.tag"
        :color="row.color"
        variant="subtle"
        size="sm"
        class="shrink-0 font-mono"
      />
      <span
        class="type-item-title min-w-0 flex-1 truncate text-left"
        :class="row.deleted ? 'text-dimmed line-through' : 'text-default'"
      >
        {{ row.name }}
      </span>
      <template v-if="row.total">
        <span class="type-micro shrink-0 text-dimmed tabular-nums">
          {{ row.done }}/{{ row.total }}
        </span>
        <UProgress
          :model-value="row.done"
          :max="row.total"
          :color="row.color"
          size="xs"
          class="w-16 shrink-0"
        />
      </template>
      <span
        v-else-if="!row.deleted"
        class="type-micro shrink-0 text-dimmed"
      >
        No cards
      </span>
    </UButton>

    <KleronListFooter
      v-model:expanded="expanded"
      :hidden-count="hiddenCount"
      :clipped="spec.clipped"
      noun="streams"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * `workstream_list` / `create` / `update` result: a coloured row per stream with
 * done/total progress counted live from the board. Rows open the stream in the
 * Kanban panel's Streams view.
 */
import { computed, onMounted, ref } from 'vue'
import type { WidgetSpec } from '@renderer/utils/kleronToolWidget'
import KleronListFooter from './KleronListFooter.vue'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useKanbanCardActions } from '@renderer/composables/useKanbanCardActions'
import { workstreamBadgeColor } from '@renderer/utils/workstreamColor'

const props = defineProps<{
  spec: Extract<WidgetSpec, { kind: 'workstreams' }>
}>()

const PREVIEW_ROWS = 5

const kanban = useKanbanStore()
const { openWorkstream } = useKanbanCardActions()

onMounted(() => void kanban.ensureLoaded())

const expanded = ref(false)

const rows = computed(() =>
  props.spec.rows.map((row) => {
    const live = kanban.workstreamByTag(row.tag)
    const cards = kanban.cardsByWorkstream[row.tag] ?? []
    return {
      tag: row.tag,
      name: live?.name ?? row.snapshot?.name ?? row.tag,
      color: workstreamBadgeColor(live?.color ?? row.snapshot?.color),
      done: cards.filter((c) => c.status === 'done').length,
      total: cards.length,
      // Gone from a loaded registry; unknown while it loads.
      deleted: !!kanban.workstreamSnapshot && !live
    }
  })
)

const visible = computed(() => (expanded.value ? rows.value : rows.value.slice(0, PREVIEW_ROWS)))

const hiddenCount = computed(() => rows.value.length - visible.value.length)
</script>
