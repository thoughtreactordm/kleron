<template>
  <UPopover
    v-model:open="open"
    :modal="false"
    :content="{
      align: 'end',
      side: 'bottom',
      sideOffset: TAB_JOIN_GAP
    }"
    :ui="{ content: contentClass }"
  >
    <IconButton
      ref="trigger"
      :label="viewMode === 'list' ? 'List grouping & display' : 'Card properties & grouping'"
      icon="i-tabler-adjustments-horizontal"
      trailing-icon="i-tabler-chevron-down"
      size="xs"
      variant="ghost"
      color="neutral"
      :class="triggerClass"
      data-kanban-properties-trigger
    />

    <template #content>
      <TabJoinSeam :join="join" />
      <div class="w-68 p-2.5 flex flex-col gap-2.5">
        <!-- List view display / grouping -->
        <template v-if="viewMode === 'list'">
          <div class="flex flex-col gap-1.5">
            <span class="type-section-label text-muted">Group list by</span>
            <UFieldGroup
              size="xs"
              class="w-full"
            >
              <UButton
                label="Status"
                icon="i-tabler-columns-3"
                :variant="listGroupBy === 'status' ? 'soft' : 'outline'"
                :color="listGroupBy === 'status' ? 'primary' : 'neutral'"
                block
                data-kanban-list-group-btn="status"
                @click="emit('update:list-group-by', 'status')"
              />
              <UButton
                label="Workstream"
                icon="i-tabler-stack-2"
                :variant="listGroupBy === 'workstream' ? 'soft' : 'outline'"
                :color="listGroupBy === 'workstream' ? 'primary' : 'neutral'"
                :disabled="!workstreamsEnabled"
                block
                data-kanban-list-group-btn="workstream"
                @click="emit('update:list-group-by', 'workstream')"
              />
            </UFieldGroup>
            <p
              v-if="!workstreamsEnabled"
              class="type-micro text-muted"
            >
              Enable Workstreams in Settings to group the list by stream.
            </p>
          </div>
        </template>

        <!-- Board view grouping & card properties -->
        <template v-else>
          <!-- Board layout / grouping -->
          <div
            v-if="workstreamsEnabled"
            class="flex items-center justify-between gap-2 pb-2 border-b border-default"
          >
            <div class="min-w-0">
              <div class="type-item-title text-highlighted">Group by workstream</div>
              <p class="type-micro text-muted">Cluster cards inside each column</p>
            </div>
            <USwitch
              :model-value="boardGroupBy === 'workstream'"
              size="sm"
              aria-label="Group by workstream"
              data-kanban-group-by-switch
              @update:model-value="
                (on: boolean) => emit('update:board-group-by', on ? 'workstream' : 'none')
              "
            />
          </div>

          <!-- Presets -->
          <div class="flex flex-col gap-1.5">
            <span class="type-section-label text-muted">Presets</span>
            <UFieldGroup
              size="xs"
              class="w-full"
            >
              <UButton
                v-for="preset in PRESETS"
                :key="preset.key"
                :label="preset.label"
                :variant="activePreset === preset.key ? 'soft' : 'outline'"
                :color="activePreset === preset.key ? 'primary' : 'neutral'"
                block
                :data-kanban-preset="preset.key"
                @click="applyPreset(preset.key)"
              />
            </UFieldGroup>
          </div>

          <!-- Per-property switches -->
          <div class="flex flex-col gap-1 max-h-72 overflow-y-auto pr-0.5">
            <span class="type-section-label text-muted mb-0.5">Card properties</span>
            <div
              v-for="item in KANBAN_CARD_PROPERTY_META"
              :key="item.key"
              class="flex items-center justify-between gap-2 py-1 px-1 rounded-md hover:bg-accented/75 transition-colors"
            >
              <span class="type-supporting text-default truncate flex-1 min-w-0">
                {{ item.label }}
              </span>
              <USwitch
                :model-value="cardProperties[item.key]"
                size="xs"
                :aria-label="item.label"
                :data-kanban-prop-switch="item.key"
                @update:model-value="(val: boolean) => toggleProperty(item.key, val)"
              />
            </div>
          </div>
        </template>
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import IconButton from '@renderer/components/shared/IconButton.vue'
import TabJoinSeam from '@renderer/components/layout/TabJoinSeam.vue'
import { TAB_JOIN_GAP, useTabJoin } from '@renderer/composables/useTabJoin'
import {
  KANBAN_CARD_PROPERTIES,
  KANBAN_CARD_PROPERTY_META,
  KANBAN_CARD_PROPERTY_PRESETS,
  type KanbanBoardGroupBy,
  type KanbanCardProperties,
  type KanbanCardProperty,
  type KanbanCardPropertyPreset,
  type KanbanListGroupBy,
  type KanbanViewMode
} from '@shared/kanban'

const props = withDefaults(
  defineProps<{
    viewMode?: KanbanViewMode
    cardProperties: KanbanCardProperties
    boardGroupBy: KanbanBoardGroupBy
    listGroupBy?: KanbanListGroupBy
    workstreamsEnabled?: boolean
  }>(),
  {
    viewMode: 'board',
    listGroupBy: 'status',
    workstreamsEnabled: false
  }
)

const emit = defineEmits<{
  'update:card-properties': [value: KanbanCardProperties]
  'update:board-group-by': [value: KanbanBoardGroupBy]
  'update:list-group-by': [value: KanbanListGroupBy]
}>()

const open = ref(false)
const trigger = ref<{ el: HTMLElement | null } | null>(null)

const { join, sheetCornerClass, triggerClass } = useTabJoin(
  () => open.value,
  () => trigger.value?.el,
  () => 'bottom'
)

const contentClass = computed(() => `relative p-0 ${sheetCornerClass.value}`)

const PRESETS: ReadonlyArray<{ key: KanbanCardPropertyPreset; label: string }> = [
  { key: 'minimal', label: 'Minimal' },
  { key: 'default', label: 'Default' },
  { key: 'all', label: 'All' }
]

const activePreset = computed<KanbanCardPropertyPreset | null>(() => {
  for (const preset of PRESETS) {
    const target = KANBAN_CARD_PROPERTY_PRESETS[preset.key]
    if (KANBAN_CARD_PROPERTIES.every((k) => props.cardProperties[k] === target[k])) {
      return preset.key
    }
  }
  return null
})

function applyPreset(preset: KanbanCardPropertyPreset): void {
  emit('update:card-properties', { ...KANBAN_CARD_PROPERTY_PRESETS[preset] })
}

function toggleProperty(key: KanbanCardProperty, value: boolean): void {
  emit('update:card-properties', { ...props.cardProperties, [key]: value })
}
</script>
