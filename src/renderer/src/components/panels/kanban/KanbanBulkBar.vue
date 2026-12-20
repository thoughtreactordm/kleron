<template>
  <Transition
    enter-active-class="transition-[transform,opacity] duration-150 ease-out motion-reduce:transition-opacity"
    enter-from-class="translate-y-2 opacity-0 motion-reduce:translate-y-0"
    enter-to-class="translate-y-0 opacity-100"
    leave-active-class="transition-[transform,opacity] duration-120 ease-in motion-reduce:transition-opacity"
    leave-from-class="translate-y-0 opacity-100"
    leave-to-class="translate-y-2 opacity-0 motion-reduce:translate-y-0"
  >
    <div
      v-if="visible"
      class="pointer-events-none absolute inset-x-0 bottom-4 z-30 flex justify-center px-4"
      data-kanban-bulk-bar
    >
      <UCard
        variant="outline"
        :ui="{ body: 'px-2.5! py-1.5!' }"
        class="fx-overlay pointer-events-auto bg-default/95 backdrop-blur-sm shadow-lg"
        role="toolbar"
        :aria-label="`Bulk actions for ${selectedCount} selected cards`"
      >
        <div class="flex items-center gap-1.5 flex-wrap">
          <UBadge
            :label="`${selectedCount} selected`"
            color="primary"
            variant="soft"
            size="sm"
            class="tabular-nums"
          />

          <USeparator
            orientation="vertical"
            class="h-4"
          />

          <!-- Move to column -->
          <UDropdownMenu
            :items="moveItems"
            :content="{ side: 'top', align: 'center' }"
          >
            <UButton
              label="Move to"
              icon="i-tabler-arrows-left-right"
              trailing-icon="i-tabler-chevron-up"
              size="xs"
              variant="ghost"
              color="neutral"
              :loading="busy"
              data-bulk-move
            />
          </UDropdownMenu>

          <!-- Set priority -->
          <UDropdownMenu
            :items="priorityItems"
            :content="{ side: 'top', align: 'center' }"
          >
            <UButton
              label="Priority"
              icon="i-tabler-flag"
              trailing-icon="i-tabler-chevron-up"
              size="xs"
              variant="ghost"
              color="neutral"
              :loading="busy"
              data-bulk-priority
            />
          </UDropdownMenu>

          <!-- Set workstream -->
          <UDropdownMenu
            v-if="workstreamsEnabled"
            :items="workstreamItems"
            :content="{ side: 'top', align: 'center' }"
          >
            <UButton
              label="Workstream"
              icon="i-tabler-stack-2"
              trailing-icon="i-tabler-chevron-up"
              size="xs"
              variant="ghost"
              color="neutral"
              :loading="busy"
              data-bulk-workstream
            />
            <template #item-leading="{ item }">
              <span
                v-if="'wsColor' in item && item.wsColor"
                class="size-2.5 shrink-0 rounded-full ring-1 ring-inset ring-default"
                :style="workstreamDotStyle(item.wsColor as string)"
              />
            </template>
          </UDropdownMenu>

          <USeparator
            orientation="vertical"
            class="h-4"
          />

          <UButton
            label="Delete"
            icon="i-tabler-trash"
            size="xs"
            variant="soft"
            color="error"
            :disabled="busy"
            data-bulk-delete
            @click="emit('delete-selected')"
          />

          <IconButton
            label="Clear selection"
            icon="i-tabler-x"
            size="xs"
            variant="ghost"
            color="neutral"
            data-bulk-clear
            @click="kanban.clearSelection()"
          />
        </div>
      </UCard>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import type { KanbanColumn, KanbanPriority } from '@shared/kanban'
import IconButton from '@renderer/components/shared/IconButton.vue'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { kanbanStatusMeta } from '@renderer/utils/kanbanMeta'
import { priorityMeta } from '@renderer/composables/useKanbanCardFields'
import { workstreamDotStyle } from '@renderer/utils/workstreamColor'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{
  columns: KanbanColumn[]
}>()

const emit = defineEmits<{
  'delete-selected': []
}>()

const kanban = useKanbanStore()
const settingsStore = useSettingsStore()
const busy = ref(false)

const workstreamsEnabled = computed(() => settingsStore.get('workstreams.enabled'))

// Count only currently visible selected cards so the bulk bar matches what the user sees.
const visibleSelectedIds = computed(() =>
  [...kanban.selectedCardIds].filter((id) => kanban.visibleCardIds.has(id))
)
const selectedCount = computed(() => visibleSelectedIds.value.length)
const visible = computed(() => selectedCount.value >= 2)

const PRIORITIES: KanbanPriority[] = ['urgent', 'high', 'medium', 'low', 'none']

const moveItems = computed<DropdownMenuItem[][]>(() => [
  props.columns.map((col) => ({
    label: col.title,
    icon: kanbanStatusMeta(col.id).icon,
    onSelect: () => void moveSelectedTo(col.id)
  }))
])

const priorityItems = computed<DropdownMenuItem[][]>(() => [
  PRIORITIES.map((p) => {
    const meta = priorityMeta(p)
    return {
      label: meta.label,
      icon: meta.icon,
      onSelect: () => void updateSelected({ priority: p }, `Couldn't update priority`)
    }
  })
])

interface WorkstreamMenuItem extends DropdownMenuItem {
  wsColor?: string
}

const workstreamItems = computed<WorkstreamMenuItem[][]>(() => {
  const streams: WorkstreamMenuItem[] = kanban.workstreams.map((ws) => ({
    label: `${ws.tag} · ${ws.name}`,
    wsColor: ws.color,
    onSelect: () => void updateSelected({ workstream: ws.tag }, `Couldn't assign workstream`)
  }))
  const clearGroup: WorkstreamMenuItem[] = [
    {
      label: 'None',
      icon: 'i-tabler-circle-dashed',
      onSelect: () => void updateSelected({ workstream: '' }, `Couldn't clear workstream`)
    }
  ]
  return streams.length ? [streams, clearGroup] : [clearGroup]
})

async function moveSelectedTo(status: string): Promise<void> {
  const ids = visibleSelectedIds.value
  if (!ids.length || busy.value) return
  busy.value = true
  try {
    const appendIndex = kanban.cardsByColumn[status]?.length ?? 0
    await kanban.moveCards(ids, status, appendIndex)
  } catch (error) {
    notifyError({ title: `Couldn't move ${ids.length} cards`, error })
  } finally {
    busy.value = false
  }
}

async function updateSelected(
  patch: { priority?: KanbanPriority; workstream?: string },
  errorTitle: string
): Promise<void> {
  const ids = visibleSelectedIds.value
  if (!ids.length || busy.value) return
  busy.value = true
  let failures = 0
  let lastError: unknown
  try {
    for (const id of ids) {
      try {
        await kanban.updateCard(id, patch)
      } catch (error) {
        failures++
        lastError = error
      }
    }
    if (failures > 0) {
      notifyError({
        title: `${errorTitle} (${failures} of ${ids.length} failed)`,
        error: lastError
      })
    }
  } finally {
    busy.value = false
  }
}
</script>
