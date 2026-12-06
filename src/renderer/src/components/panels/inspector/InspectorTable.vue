<template>
  <div class="flex h-full min-h-0 flex-col">
    <div class="flex shrink-0 flex-wrap items-center gap-2 border-b border-default px-3 py-1.5">
      <UInput
        v-model="search"
        icon="i-lucide-search"
        size="xs"
        placeholder="Search records…"
        class="w-48"
        :ui="{ trailing: 'pe-1' }"
      >
        <template
          v-if="search"
          #trailing
        >
          <UButton
            icon="i-lucide-x"
            size="xs"
            color="neutral"
            variant="link"
            aria-label="Clear search"
            @click="search = ''"
          />
        </template>
      </UInput>
      <UDropdownMenu
        v-if="filterMenu.length"
        :items="filterMenu"
        :content="{ align: 'start' }"
      >
        <UButton
          icon="i-lucide-list-filter"
          size="xs"
          color="neutral"
          variant="ghost"
          label="Filter"
          trailing-icon="i-lucide-chevron-down"
        />
      </UDropdownMenu>
      <UBadge
        v-for="(filterValue, key) in filters"
        :key="key"
        color="neutral"
        variant="subtle"
        size="sm"
      >
        {{ columnLabel(key) }}: {{ String(filterValue) }}
        <template #trailing>
          <UButton
            icon="i-lucide-x"
            size="xs"
            color="neutral"
            variant="link"
            class="p-0"
            :aria-label="`Clear the ${columnLabel(key)} filter`"
            @click="clearFilter(key)"
          />
        </template>
      </UBadge>
      <span class="type-supporting ml-auto text-muted">
        {{ countLabel }}
      </span>
      <UTooltip text="Add the selected record to the chat as context">
        <UButton
          icon="i-lucide-message-square-plus"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Add selected record to chat"
          :disabled="!selected"
          @click="addToChat"
        />
      </UTooltip>
    </div>

    <div class="min-h-0 flex-1 overflow-auto">
      <UTable
        v-model:sorting="sorting"
        :data="records"
        :columns="columns"
        :loading="loading"
        :sorting-options="{ manualSorting: true }"
        :meta="tableMeta"
        :get-row-id="(row: ModelRecord) => row.ref.recordId"
        sticky
        class="min-w-full"
        :ui="{ td: 'py-1.5', th: 'py-1.5' }"
        @select="onSelect"
      >
        <template #empty>
          <UEmpty
            icon="i-lucide-table"
            :title="
              search || Object.keys(filters).length ? 'No matching records' : 'No records yet'
            "
            :description="
              search || Object.keys(filters).length
                ? 'Change the search or clear a filter.'
                : `${type.label} has no records in its source.`
            "
            variant="naked"
            size="sm"
          />
        </template>
      </UTable>
      <div
        v-if="nextCursor"
        class="flex justify-center p-2"
      >
        <UButton
          size="xs"
          color="neutral"
          variant="soft"
          label="Load more"
          :loading="loading"
          @click="load(false)"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  computed,
  h,
  onBeforeUnmount,
  ref,
  resolveComponent,
  shallowRef,
  watch,
  type VNode
} from 'vue'
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import type { Column, SortingState } from '@tanstack/vue-table'
import {
  MODEL_PAGE_DEFAULT,
  MODEL_PAGE_MAX,
  type ModelChange,
  type ModelRecord,
  type ModelType
} from '@shared/projectModel'
import type { SpaceId } from '@shared/spaces'
import { cellText, tableColumns } from '@renderer/utils/inspectorSchema'
import { buildEntityCard, setEntityDragData } from '@renderer/utils/entityContextCard'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{
  type: ModelType
  spaceId: SpaceId | null
  panelId: string
  selectedId?: string
  changes: { seq: number; changes: ModelChange[] } | null
}>()

const emit = defineEmits<{
  select: [record: ModelRecord]
  open: [record: ModelRecord]
}>()

const UButton = resolveComponent('UButton')
const UIcon = resolveComponent('UIcon')
const UTooltip = resolveComponent('UTooltip')

const records = shallowRef<ModelRecord[]>([])
const nextCursor = ref<string | null>(null)
const total = ref<number | undefined>(undefined)
const loading = ref(false)
const search = ref('')
const sorting = ref<SortingState>([])
const filters = ref<Record<string, unknown>>({})

const specs = computed(() => tableColumns(props.type))
const selected = computed(() => records.value.find((r) => r.ref.recordId === props.selectedId))

const countLabel = computed(() => {
  const shown = records.value.length
  const of = total.value !== undefined && total.value > shown ? ` of ${total.value}` : ''
  return `${shown}${of} ${shown === 1 && !of ? 'record' : 'records'}`
})

function columnLabel(key: string): string {
  return specs.value.find((c) => c.key === key)?.label ?? key
}

// Bumped per load, so a slow page never lands over a newer one.
let loadVersion = 0

/**
 * Load the first page (`reset`), or the next one. A live refresh re-reads as
 * many rows as are shown, so "Load more" pages don't collapse on every edit.
 */
async function load(reset = true, keepCount = false): Promise<void> {
  const version = ++loadVersion
  loading.value = true
  try {
    const limit = keepCount
      ? Math.min(Math.max(records.value.length, MODEL_PAGE_DEFAULT), MODEL_PAGE_MAX)
      : MODEL_PAGE_DEFAULT
    const page = await window.api.modelQuery(
      {
        typeId: props.type.id,
        search: search.value.trim() || undefined,
        filter: Object.keys(filters.value).length ? { ...filters.value } : undefined,
        sort: sorting.value.map((s) => ({ field: s.id, dir: s.desc ? 'desc' : 'asc' })),
        limit,
        cursor: reset ? undefined : (nextCursor.value ?? undefined)
      },
      props.spaceId ?? undefined
    )
    if (version !== loadVersion) return
    records.value = reset ? page.records : [...records.value, ...page.records]
    nextCursor.value = page.nextCursor
    total.value = page.total
  } catch (error) {
    if (version !== loadVersion) return
    notifyError({ title: `Couldn't read ${props.type.label} records`, error })
  } finally {
    if (version === loadVersion) loading.value = false
  }
}

watch(
  () => [props.type.id, sorting.value, filters.value],
  () => load(),
  {
    immediate: true,
    deep: true
  }
)

let searchTimer: ReturnType<typeof setTimeout> | null = null
watch(search, () => {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => void load(), 150)
})
onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer)
})

// Live updates: any change to the type re-reads the rows on screen.
watch(
  () => props.changes?.seq,
  () => void load(true, true)
)

// ── Filters: enum and boolean columns, one value each ─────────────────────
const filterMenu = computed<DropdownMenuItem[][]>(() => {
  const items = specs.value
    .filter((c) => c.options || c.boolean)
    .map((c): DropdownMenuItem => ({
      label: c.label,
      children: (c.boolean ? [true, false] : (c.options ?? [])).map((v) => ({
        label: String(v),
        type: 'checkbox' as const,
        checked: filters.value[c.key] === v,
        onSelect: () => {
          const next = { ...filters.value }
          if (next[c.key] === v) delete next[c.key]
          else next[c.key] = v
          filters.value = next
        }
      }))
    }))
  return items.length ? [items] : []
})

function clearFilter(key: string): void {
  const next = { ...filters.value }
  delete next[key]
  filters.value = next
}

// ── Columns ───────────────────────────────────────────────────────────────
/** A header button cycling the sort: none → ascending → descending → none. */
function sortHeader(column: Column<ModelRecord>, label: string): VNode {
  const sorted = column.getIsSorted()
  return h(UButton, {
    color: 'neutral',
    variant: 'ghost',
    size: 'xs',
    label,
    class: '-mx-2',
    trailingIcon:
      sorted === 'asc'
        ? 'i-lucide-arrow-up-narrow-wide'
        : sorted === 'desc'
          ? 'i-lucide-arrow-down-wide-narrow'
          : 'i-lucide-chevrons-up-down',
    onClick: () => {
      if (sorted === 'desc') column.clearSorting()
      else column.toggleSorting(sorted === 'asc')
    }
  })
}

/** The title cell is the drag handle: drop it in chat for an `entity` card (W6). */
function titleCell(record: ModelRecord): VNode {
  return h(
    'span',
    {
      draggable: 'true',
      class: 'flex cursor-grab items-center gap-1.5 font-medium',
      title: 'Drag into chat to add as context',
      onDragstart: (event: DragEvent) => setEntityDragData(event, record, props.type, props.panelId)
    },
    [
      h(UIcon, { name: 'i-lucide-grip-vertical', class: 'size-3.5 shrink-0 text-dimmed' }),
      h('span', { class: 'truncate' }, record.title),
      record.issues?.length
        ? h(
            UTooltip,
            { text: `${record.issues.length} schema problem(s); open it to see them` },
            () =>
              h(UIcon, { name: 'i-lucide-triangle-alert', class: 'size-3.5 shrink-0 text-warning' })
          )
        : null
    ]
  )
}

const columns = computed<TableColumn<ModelRecord>[]>(() => {
  const [first, ...rest] = specs.value
  const titleColumn: TableColumn<ModelRecord> = {
    id: first?.key ?? '$title',
    accessorFn: (r) => r.title,
    enableSorting: !!first,
    header: ({ column }) => (first ? sortHeader(column, first.label) : 'Record'),
    cell: ({ row }) => titleCell(row.original),
    meta: { class: { td: 'max-w-64' } }
  }
  const dataColumns = rest.map((spec): TableColumn<ModelRecord> => ({
    id: spec.key,
    accessorFn: (r) => r.data[spec.key],
    enableSorting: true,
    header: ({ column }) => sortHeader(column, spec.label),
    cell: ({ row }) => cellText(row.original.data[spec.key]),
    meta: { class: { td: 'max-w-64 truncate' } }
  }))
  const actions: TableColumn<ModelRecord> = {
    id: '$actions',
    header: '',
    enableSorting: false,
    cell: ({ row }) =>
      h(UButton, {
        icon: props.type.writable ? 'i-lucide-square-pen' : 'i-lucide-eye',
        size: 'xs',
        color: 'neutral',
        variant: 'ghost',
        'aria-label': props.type.writable ? 'Edit record' : 'View record',
        onClick: (event: Event) => {
          event.stopPropagation()
          emit('open', row.original)
        }
      }),
    meta: { class: { td: 'w-10 text-right' } }
  }
  return [titleColumn, ...dataColumns, actions]
})

const tableMeta = computed(() => ({
  class: {
    tr: (row: { original: ModelRecord }) =>
      row.original.ref.recordId === props.selectedId ? 'bg-elevated' : ''
  }
}))

let lastClick: { id: string; at: number } | null = null

/** Click selects; a second click on the same row within 400 ms opens it. */
function onSelect(_event: Event, row: { original: ModelRecord }): void {
  const id = row.original.ref.recordId
  const now = Date.now()
  if (lastClick && lastClick.id === id && now - lastClick.at < 400) {
    lastClick = null
    emit('open', row.original)
    return
  }
  lastClick = { id, at: now }
  emit('select', row.original)
}

function addToChat(): void {
  if (selected.value) {
    useContextCardsStore().add(buildEntityCard(selected.value, props.type, props.panelId))
  }
}

defineExpose({ selected })
</script>
