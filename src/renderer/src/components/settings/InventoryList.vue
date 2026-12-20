<template>
  <!-- The shared settings inventory (spec-settings-inventories IN1–IN6): a header with
       count + toolbar + refresh, notices, a filter past INVENTORY_FILTER_AT items, then one
       or more groups of rows. Rows expand in place when `expandable` says so (one open at a
       time), or emit `open` in drill mode. -->
  <section>
    <!-- A nested list (Storage's chats) has none of these, so no header row at all. -->
    <div
      v-if="title || description || refreshLabel || $slots.toolbar"
      class="flex items-end justify-between gap-4 mb-3"
    >
      <div class="min-w-0">
        <div
          v-if="title"
          class="flex items-center gap-2"
        >
          <p class="type-section-label">{{ title }}</p>
          <UBadge
            v-if="counted && list.total.value"
            :label="String(list.total.value)"
            variant="subtle"
            color="neutral"
            size="sm"
            class="tabular-nums"
          />
        </div>
        <p
          v-if="description"
          class="text-xs text-muted"
        >
          {{ description }}
        </p>
      </div>
      <div class="flex items-center gap-1 shrink-0">
        <slot name="toolbar" />
        <UTooltip
          v-if="refreshLabel"
          :text="refreshLabel"
        >
          <UButton
            icon="i-lucide-refresh-cw"
            variant="ghost"
            color="neutral"
            size="sm"
            :loading="refreshing"
            :aria-label="refreshLabel"
            @click="emit('refresh')"
          />
        </UTooltip>
      </div>
    </div>

    <div
      v-if="$slots.notices"
      class="space-y-2 mb-3"
    >
      <slot name="notices" />
    </div>

    <UInput
      v-if="list.filterable.value"
      v-model="list.query.value"
      aria-label="Filter"
      icon="i-lucide-search"
      placeholder="Filter…"
      size="sm"
      class="w-64 mb-3"
    />

    <!-- An error keeps whatever rows already loaded underneath it. -->
    <UAlert
      v-if="error"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      :title="error.title"
      :description="error.description"
      :actions="[
        { label: 'Retry', color: 'neutral', variant: 'outline', onClick: () => emit('refresh') }
      ]"
      class="mb-3"
    />

    <!-- Loading: skeleton rows in the same frame the list will fill. -->
    <div
      v-if="list.view.value === 'loading'"
      class="fx-card rounded-lg ring ring-default divide-y divide-default"
    >
      <div
        v-for="n in 3"
        :key="n"
        class="flex items-center gap-3 px-4 py-3"
      >
        <USkeleton class="size-4 rounded-full" />
        <USkeleton class="h-4 w-48" />
        <span class="flex-1" />
        <USkeleton class="h-4 w-16" />
      </div>
    </div>

    <UEmpty
      v-else-if="list.view.value === 'empty'"
      :icon="empty.icon"
      :title="empty.title"
      :description="empty.description"
      :actions="empty.actions"
      variant="outline"
      size="sm"
    />

    <template v-else-if="list.view.value === 'list'">
      <div
        v-for="(g, gi) in list.shownGroups.value"
        :key="g.id"
        :class="gi > 0 && 'mt-4'"
      >
        <div
          v-if="g.label"
          class="flex items-center gap-1.5 mb-1.5 min-h-6"
        >
          <UButton
            v-if="g.collapsible"
            :label="g.label"
            variant="ghost"
            color="neutral"
            size="xs"
            trailing-icon="i-lucide-chevron-down"
            class="-ml-2 text-muted"
            :aria-expanded="list.groupOpen(g)"
            :ui="{ trailingIcon: ['transition-transform', list.groupOpen(g) && 'rotate-180'] }"
            @click="list.toggleGroup(g)"
          />
          <span
            v-else
            class="text-xs font-medium text-muted"
            >{{ g.label }}</span
          >
          <span class="text-xs text-dimmed tabular-nums">{{ g.items.length }}</span>
        </div>

        <UEmpty
          v-if="!g.items.length && g.empty && !hasAddRow(gi)"
          :icon="g.empty.icon"
          :title="g.empty.title"
          :description="g.empty.description"
          :actions="g.empty.actions"
          variant="outline"
          size="sm"
        />
        <UTable
          v-else-if="list.groupOpen(g)"
          :expanded="expandedFor(g)"
          :data="g.items"
          :columns="allColumns"
          :get-row-id="rowId"
          :meta="meta"
          :ui="{
            root: 'fx-card rounded-lg ring ring-default',
            thead: 'hidden',
            tr: 'group data-[expanded=true]:bg-elevated/40',
            td: 'py-2.5',
            // Under an add row the group's UEmpty sits in the table; without one, no row.
            empty: g.empty ? 'p-0' : 'hidden'
          }"
          @select="onSelect"
        >
          <template #empty>
            <UEmpty
              v-if="g.empty"
              :icon="g.empty.icon"
              :title="g.empty.title"
              :description="g.empty.description"
              :actions="g.empty.actions"
              variant="naked"
              size="sm"
            />
          </template>

          <template
            v-if="hasAddRow(gi)"
            #body-top
          >
            <tr class="border-b border-default">
              <td
                :colspan="allColumns.length"
                class="p-2"
              >
                <slot name="add-row" />
              </td>
            </tr>
          </template>

          <template
            v-for="name in cellSlots()"
            :key="name"
            #[name]="scope"
          >
            <slot
              :name="name"
              v-bind="scope"
            />
          </template>

          <template #chevron-cell="{ row }">
            <UIcon
              v-if="drill && drillable(row.original)"
              :name="drillIcon?.(row.original) ?? 'i-lucide-chevron-right'"
              class="size-4 text-dimmed transition-transform motion-safe:group-hover:translate-x-0.5 group-hover:text-muted"
            />
            <UIcon
              v-else-if="expandable(row.original)"
              name="i-lucide-chevron-down"
              class="size-4 text-dimmed transition-transform duration-200 group-hover:text-muted"
              :class="row.getIsExpanded() && 'rotate-180'"
            />
          </template>

          <template #expanded="{ row }">
            <Transition
              appear
              enter-active-class="transition duration-200 ease-out"
              enter-from-class="opacity-0 motion-safe:-translate-y-1"
            >
              <div
                class="px-1 pb-2 cursor-default whitespace-normal"
                :data-inventory-item="row.original.id"
              >
                <slot
                  name="panel"
                  :item="row.original"
                />
              </div>
            </Transition>
          </template>
        </UTable>
      </div>

      <p
        v-if="list.noMatches.value"
        class="text-sm text-muted py-6 text-center"
      >
        Nothing matches “{{ list.query.value.trim() }}”.
      </p>
    </template>
  </section>
</template>

<script setup lang="ts" generic="T extends InventoryItem">
import { computed, ref, useSlots, watch } from 'vue'
import type { TableColumn, TableProps, TableRow } from '@nuxt/ui'
import {
  useInventoryList,
  type InventoryEmpty,
  type InventoryGroup,
  type InventoryItem
} from '@renderer/composables/useInventoryList'

const props = withDefaults(
  defineProps<{
    /** Leave it out when the tab's own heading already names the list. */
    title?: string
    description?: string
    groups: InventoryGroup<T>[]
    columns: TableColumn<T>[]
    /** Which rows expand in place into the `#panel` slot. */
    expandable?: (item: T) => boolean
    /** Rows open a page (emit `open`) instead of expanding in place. */
    drill?: boolean
    /** Which rows open a page when `drill` is true (defaults to all rows). */
    drillable?: (item: T) => boolean
    drillIcon?: (item: T) => string
    /** Extra classes on a row's `<tr>` (e.g. drag-and-drop highlight). */
    rowClass?: (item: T, index: number) => string
    /** A row to glow briefly: the one a drill page just came back from (SettingsDrill). */
    glow?: string | null
    /** What the filter matches on. */
    searchText?: (item: T) => string
    /** Tooltip for the refresh button, naming what it re-reads. No label, no button. */
    refreshLabel?: string
    /** Show the item count beside the title. */
    counted?: boolean
    /** Offer the filter past INVENTORY_FILTER_AT items; off for a fixed set of rows. */
    filterable?: boolean
    refreshing?: boolean
    loading?: boolean
    error?: { title: string; description?: string } | null
    empty: InventoryEmpty
  }>(),
  {
    title: undefined,
    description: undefined,
    expandable: () => false,
    drillable: () => true,
    drillIcon: undefined,
    rowClass: undefined,
    glow: null,
    searchText: (i: InventoryItem) => i.id,
    refreshLabel: undefined,
    counted: false,
    filterable: true,
    error: null
  }
)
const emit = defineEmits<{ refresh: []; open: [item: T] }>()
const slots = useSlots()

const list = useInventoryList<T>({
  groups: () => props.groups,
  loading: () => props.loading,
  error: () => !!props.error,
  hasAddRow: () => !!slots['add-row'],
  expandable: (i) => props.expandable(i),
  drill: () => props.drill,
  searchText: (i) => props.searchText(i),
  filterable: () => props.filterable,
  onOpen: (i) => emit('open', i)
})

const allColumns = computed<TableColumn<T>[]>(() => [
  ...props.columns,
  { id: 'chevron', meta: { class: { td: 'w-8 pl-0' } } }
])

// The glow lands lit, then fades on the next frame: the transition class only goes on
// for the fade, so the row doesn't fade *in* and hover stays snappy on every other row.
const glowLit = ref(false)
watch(
  () => props.glow,
  (id) => {
    if (!id) return
    glowLit.value = true
    requestAnimationFrame(() => requestAnimationFrame(() => (glowLit.value = false)))
  },
  { immediate: true }
)

function glowClass(id: string): string {
  if (id !== props.glow) return ''
  return glowLit.value ? 'bg-primary/10' : 'transition-colors duration-700'
}

// Only rows that do something on click look clickable.
const meta: TableProps<T>['meta'] = {
  class: {
    tr: (row) =>
      [
        (props.drill && props.drillable(row.original)) || props.expandable(row.original)
          ? 'cursor-pointer hover:bg-elevated/50'
          : '',
        glowClass(row.original.id),
        props.rowClass?.(row.original, row.index) ?? ''
      ]
        .filter(Boolean)
        .join(' ')
  }
}

const rowId = (i: T): string => i.id

/** The add row lives at the top of the first group's table. */
const hasAddRow = (gi: number): boolean => gi === 0 && !!slots['add-row']

function expandedFor(g: InventoryGroup<T>): Record<string, boolean> {
  const id = list.openId.value
  return id && g.items.some((i) => i.id === id) ? { [id]: true } : {}
}

/** `<column>-cell` slots pass straight through to UTable. */
function cellSlots(): string[] {
  return Object.keys(slots).filter((n) => n.endsWith('-cell') && n !== 'chevron-cell')
}

// UTable ignores clicks on buttons, inputs and links, so a row's control never toggles it,
// and the expanded panel is its own row, so clicks inside it don't either.
function onSelect(_e: Event, row: TableRow<T>): void {
  if (props.drill && !props.drillable(row.original)) return
  list.select(row.original)
}

defineExpose({ open: list.open, close: list.close })
</script>
