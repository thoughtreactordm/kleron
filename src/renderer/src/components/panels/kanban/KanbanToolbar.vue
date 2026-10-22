<template>
  <div class="flex items-center gap-2 px-3 py-2 border-b border-default shrink-0">
    <UInput
      v-model="filterModel"
      size="sm"
      icon="i-lucide-search"
      placeholder="Filter cards…"
      class="flex-1 max-w-60"
    />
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
import { computed } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import type { KanbanCardDensity, KanbanColumn, KanbanViewMode } from '@shared/kanban'
import { KANBAN_CARD_DENSITIES } from '@shared/kanban'
import { useKanbanStore } from '@renderer/stores/kanban'

const props = withDefaults(
  defineProps<{
    filter: string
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
  'update:filter': [value: string]
  'update:density': [value: KanbanCardDensity]
  'update:view-mode': [value: KanbanViewMode]
  'toggle-column': [columnId: string]
  'manage-workstreams': []
  refresh: []
  'delete-selected': []
}>()

const kanban = useKanbanStore()

const filterModel = computed({
  get: () => props.filter,
  set: (v: string) => emit('update:filter', v)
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
