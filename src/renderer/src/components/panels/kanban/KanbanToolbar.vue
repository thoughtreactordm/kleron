<template>
  <div class="flex items-center gap-2 px-3 py-2 border-b border-default shrink-0">
    <UInput
      v-model="filterModel"
      size="sm"
      icon="i-lucide-search"
      placeholder="Filter cards…"
      class="flex-1 max-w-60"
    />
    <div class="flex items-center gap-0.5 ml-auto">
      <UButton
        v-if="kanban.hasCardSelection"
        size="xs"
        variant="soft"
        color="error"
        icon="i-lucide-trash-2"
        :label="`Delete ${kanban.selectedCount}`"
        class="mr-1"
        @click="emit('delete-selected')"
      />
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
      <UTooltip text="Fire all To-Do cards (coming soon)">
        <UButton
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-play"
          label="Fire To-Do"
          disabled
        />
      </UTooltip>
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
      <UTooltip text="Open board folder">
        <UButton
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-folder-open"
          @click="emit('open-folder')"
        />
      </UTooltip>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import type { KanbanCardDensity, KanbanColumn } from '@shared/kanban'
import { KANBAN_CARD_DENSITIES } from '@shared/kanban'
import { useKanbanStore } from '@renderer/stores/kanban'

const props = defineProps<{
  filter: string
  density: KanbanCardDensity
  columns: KanbanColumn[]
  hiddenColumnIds: string[]
  refreshing?: boolean
}>()

const emit = defineEmits<{
  'update:filter': [value: string]
  'update:density': [value: KanbanCardDensity]
  'toggle-column': [columnId: string]
  refresh: []
  'open-folder': []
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
