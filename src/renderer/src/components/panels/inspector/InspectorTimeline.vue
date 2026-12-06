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
      <USelect
        v-if="fields.length > 1"
        v-model="fieldKey"
        :items="fieldItems"
        size="xs"
        class="w-40"
        aria-label="Order the timeline by"
      />
      <span
        v-else
        class="type-supporting text-muted"
      >
        By {{ field.label.toLowerCase() }}
      </span>
      <UButton
        :icon="descending ? 'i-lucide-arrow-down-wide-narrow' : 'i-lucide-arrow-up-narrow-wide'"
        size="xs"
        color="neutral"
        variant="ghost"
        :label="descending ? 'Latest first' : 'Earliest first'"
        @click="descending = !descending"
      />
    </InspectorRecordToolbar>

    <div class="min-h-0 flex-1 overflow-auto px-3 py-2">
      <div
        v-if="loading && !records.length"
        class="flex flex-col gap-3"
      >
        <USkeleton
          v-for="n in 4"
          :key="n"
          class="h-10 w-full"
        />
      </div>
      <UEmpty
        v-else-if="!records.length"
        icon="i-lucide-calendar-range"
        title="No records yet"
        :description="`${type.label} has no records in its source.`"
        variant="naked"
        size="sm"
      />
      <UTimeline
        v-else
        :items="items"
        color="neutral"
        size="2xs"
        :ui="{ title: 'w-full', date: 'tabular-nums' }"
        @select="(_event: Event, item: TimelineRecordItem) => onRecordClick(item.record)"
      >
        <template #title="{ item }">
          <span
            draggable="true"
            :class="[
              'flex w-full cursor-pointer items-center gap-1.5 rounded-sm',
              item.value === selectedId ? 'font-semibold text-primary' : ''
            ]"
            title="Drag into chat to add as context; click again to open"
            @dragstart="setEntityDragData($event, item.record, type, panelId)"
          >
            <span class="truncate">{{ item.title }}</span>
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
      </UTimeline>
    </div>
  </div>
</template>

<script setup lang="ts">
// The inspector's timeline view (WS3-19, spec-widget-sdk-inspectors §4.2):
// records in order of a date field, or an integer named for an order
// (`chapter`). The value shows as written, so a calendar that isn't ISO
// still reads right; records without one sort last.
import { computed, ref, watch } from 'vue'
import type { ModelChange, ModelRecord, ModelType } from '@shared/projectModel'
import type { SpaceId } from '@shared/spaces'
import { cellText, type TimelineField } from '@renderer/utils/inspectorSchema'
import { setEntityDragData } from '@renderer/utils/entityContextCard'
import InspectorRecordToolbar from './InspectorRecordToolbar.vue'
import { bodyExcerpt, selectOrOpen, useInspectorRecords } from './useInspectorRecords'

interface TimelineRecordItem {
  value: string
  date: string
  title: string
  description?: string
  icon: string
  record: ModelRecord
}

const props = defineProps<{
  type: ModelType
  /** The candidate fields, from `timelineFields`; never empty. */
  fields: TimelineField[]
  spaceId: SpaceId | null
  panelId: string
  selectedId?: string
  changes: { seq: number; changes: ModelChange[] } | null
}>()

const emit = defineEmits<{
  select: [record: ModelRecord]
  open: [record: ModelRecord]
}>()

const fieldKey = ref(props.fields[0].key)
watch(
  () => props.fields,
  (fields) => {
    if (!fields.some((f) => f.key === fieldKey.value)) fieldKey.value = fields[0].key
  }
)
const field = computed(() => props.fields.find((f) => f.key === fieldKey.value) ?? props.fields[0])
const fieldItems = computed(() =>
  props.fields.map((f) => ({ label: `By ${f.label.toLowerCase()}`, value: f.key }))
)
const descending = ref(false)

const onRecordClick = selectOrOpen(
  (record) => emit('select', record),
  (record) => emit('open', record)
)

const { records, loading, truncated, selected } = useInspectorRecords({
  type: () => props.type,
  spaceId: () => props.spaceId,
  changes: () => props.changes,
  selectedId: () => props.selectedId,
  sort: () => [{ field: field.value.key, dir: descending.value ? 'desc' : 'asc' }]
})

const items = computed(() =>
  records.value.map((record): TimelineRecordItem => {
    const value = record.data[field.value.key]
    const missing = value === undefined || value === null || value === ''
    return {
      value: record.ref.recordId,
      date: missing
        ? `No ${field.value.label.toLowerCase()}`
        : field.value.kind === 'order'
          ? `${field.value.label} ${cellText(value)}`
          : cellText(value),
      title: record.title,
      description: bodyExcerpt(record),
      icon: missing ? 'i-lucide-circle-dashed' : 'i-lucide-circle-dot',
      record
    }
  })
)
</script>
