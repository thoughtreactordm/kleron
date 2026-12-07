<template>
  <div class="flex h-full min-h-0 flex-col">
    <InspectorRecordToolbar
      :type="type"
      :panel-id="panelId"
      :count="records.length"
      :truncated="truncated"
      :selected="selected"
      @open="emit('open', $event)"
    >
      <span class="type-supporting text-muted">Nested by {{ parentLabel }}</span>
    </InspectorRecordToolbar>

    <div class="min-h-0 flex-1 overflow-auto p-1">
      <div
        v-if="loading && !records.length"
        class="flex flex-col gap-2 p-2"
      >
        <USkeleton
          v-for="n in 5"
          :key="n"
          class="h-6 w-full"
        />
      </div>
      <UEmpty
        v-else-if="!records.length"
        icon="i-lucide-list-tree"
        title="No records yet"
        :description="`${type.label} has no records in its source.`"
        variant="naked"
        size="sm"
      />
      <UTree
        v-else
        v-model:expanded="expanded"
        :model-value="selectedItem"
        :items="items"
        :get-key="(item: RecordTreeItem) => item.value"
        color="neutral"
        size="sm"
        @select="(_event: unknown, item: RecordTreeItem) => onRecordClick(item.record)"
      >
        <template #item-label="{ item }">
          <span
            draggable="true"
            class="flex min-w-0 items-center gap-1.5"
            title="Drag into chat to add as context; click again to open"
            @dragstart="setEntityDragData($event, item.record, type, panelId)"
          >
            <span class="truncate">{{ item.label }}</span>
            <UTooltip
              v-if="item.record.issues?.length"
              :text="`${item.record.issues.length} schema problem(s); open it to see them`"
            >
              <UIcon
                name="i-lucide-triangle-alert"
                class="size-3.5 shrink-0 text-warning"
              />
            </UTooltip>
          </span>
        </template>
      </UTree>
    </div>
  </div>
</template>

<script setup lang="ts">
// The inspector's tree view (WS3-19, spec-widget-sdk-inspectors §4.2): records
// nested under the type's parent field, a self-relation like `place.region`.
import { computed, ref, watch } from 'vue'
import type { ModelChange, ModelRecord, ModelType } from '@shared/projectModel'
import type { SpaceId } from '@shared/spaces'
import {
  buildRecordTree,
  tableColumns,
  titleKey,
  type RecordTreeNode
} from '@renderer/utils/inspectorSchema'
import { setEntityDragData } from '@renderer/utils/entityContextCard'
import InspectorRecordToolbar from './InspectorRecordToolbar.vue'
import { selectOrOpen, useInspectorRecords } from './useInspectorRecords'

interface RecordTreeItem {
  value: string
  label: string
  icon?: string
  record: ModelRecord
  children?: RecordTreeItem[]
}

const props = defineProps<{
  type: ModelType
  parentField: string
  spaceId: SpaceId | null
  panelId: string
  selectedId?: string
  changes: { seq: number; changes: ModelChange[] } | null
}>()

const emit = defineEmits<{
  select: [record: ModelRecord]
  open: [record: ModelRecord]
}>()

const { records, loading, truncated, selected } = useInspectorRecords({
  type: () => props.type,
  spaceId: () => props.spaceId,
  changes: () => props.changes,
  selectedId: () => props.selectedId,
  sort: () => [{ field: titleKey(props.type) ?? '$id', dir: 'asc' }]
})

const parentLabel = computed(
  () =>
    tableColumns(props.type).find((c) => c.key === props.parentField)?.label ?? props.parentField
)

function toItem(node: RecordTreeNode<ModelRecord>): RecordTreeItem {
  const id = node.record.ref.recordId
  return {
    value: id,
    label: node.record.title,
    icon: node.children.length ? undefined : 'i-lucide-file-text',
    record: node.record,
    children: node.children.length ? node.children.map(toItem) : undefined
  }
}

const items = computed(() => buildRecordTree(records.value, props.parentField).map(toItem))

const byId = computed(() => {
  const map = new Map<string, RecordTreeItem>()
  const walk = (list: RecordTreeItem[]): void => {
    for (const item of list) {
      map.set(item.value, item)
      if (item.children) walk(item.children)
    }
  }
  walk(items.value)
  return map
})

const selectedItem = computed(() =>
  props.selectedId ? byId.value.get(props.selectedId) : undefined
)

// Everything starts open: a vault's hierarchy is shallow, and a closed tree
// hides the records. New parents open too; a branch the user closed stays shut.
const expanded = ref<string[]>([])
const known = new Set<string>()
watch(
  items,
  () => {
    const parents = [...byId.value.values()].filter((i) => i.children).map((i) => i.value)
    const fresh = parents.filter((id) => !known.has(id))
    fresh.forEach((id) => known.add(id))
    if (fresh.length) expanded.value = [...expanded.value, ...fresh]
  },
  { immediate: true }
)

const onRecordClick = selectOrOpen(
  (record) => emit('select', record),
  (record) => emit('open', record)
)
</script>
