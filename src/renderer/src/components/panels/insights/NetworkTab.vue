<template>
  <div class="h-full flex flex-col overflow-hidden">
    <!-- Status filter, search and clear: one header, sized like Settings'. -->
    <PanelHeader>
      <div class="flex min-w-0 flex-1 items-center gap-2">
        <USelect
          v-model="statusFilter"
          :items="STATUS_FILTERS"
          size="sm"
          class="w-24 shrink-0"
          aria-label="Filter by status"
        />
        <InsightsSearch
          v-model="search"
          placeholder="Filter requests…"
        />
      </div>
      <template #actions>
        <UTooltip text="Clear all">
          <UButton
            icon="i-lucide-trash-2"
            size="xs"
            variant="ghost"
            color="neutral"
            aria-label="Clear all"
            :disabled="feedStore.events.length === 0"
            @click="feedStore.clearAll()"
          />
        </UTooltip>
      </template>
    </PanelHeader>

    <!-- Outside the table, not its #empty slot: a table cell never fills the
         panel, so PanelEmpty couldn't centre itself in one. -->
    <PanelEmpty
      v-if="visibleEvents.length === 0"
      icon="i-lucide-globe"
      :title="feedStore.networkEventCount ? 'No matching requests' : 'No network activity'"
      :description="
        feedStore.networkEventCount
          ? 'Try another search or status.'
          : 'Requests the Browser makes appear here.'
      "
    />
    <UTable
      v-else
      :data="visibleEvents"
      :columns="columns"
      :get-row-id="(event: InsightEvent) => event.id"
      sticky
      :virtualize="{ estimateSize: INSIGHTS_ROW_HEIGHT, overscan: 20 }"
      :meta="{ class: { tr: rowClass } }"
      class="min-h-0 flex-1"
      :ui="INSIGHTS_TABLE_UI"
      @select="(_e: Event, row: TableRow<InsightEvent>) => feedStore.select(row.original.id)"
    >
      <template #status-cell="{ row }">
        <UBadge
          v-if="net(row.original).failed"
          label="ERR"
          size="xs"
          color="error"
          variant="soft"
        />
        <UBadge
          v-else-if="net(row.original).status !== undefined"
          :label="String(net(row.original).status)"
          size="xs"
          :color="httpStatusColor(net(row.original).status!)"
          variant="soft"
        />
        <UIcon
          v-else
          name="i-lucide-loader"
          class="size-3 animate-spin text-muted"
        />
      </template>
      <template #method-cell="{ row }">
        <span class="font-mono text-toned">{{ net(row.original).method }}</span>
      </template>
      <template #name-cell="{ row }">
        <UTooltip :text="net(row.original).url">
          <span class="block truncate text-default">{{ shortPath(net(row.original).url, 1) }}</span>
        </UTooltip>
      </template>
      <template #type-cell="{ row }">
        <span class="block truncate text-muted">{{ shortMime(net(row.original).mimeType) }}</span>
      </template>
      <template #size-cell="{ row }">
        <span class="tabular-nums text-muted">{{ formatBytes(net(row.original).sizeBytes) }}</span>
      </template>
      <template #time-cell="{ row }">
        <span class="tabular-nums text-muted">{{ formatMs(net(row.original).durationMs) }}</span>
      </template>
    </UTable>

    <!-- Detail -->
    <InsightsDetailPane
      v-if="selected"
      @close="feedStore.select(null)"
    >
      <template #title>
        <UBadge
          :label="net(selected).method"
          size="xs"
          color="neutral"
          variant="outline"
        />
        <UBadge
          v-if="net(selected).failed"
          label="failed"
          size="xs"
          color="error"
          variant="soft"
        />
        <UBadge
          v-else-if="net(selected).status !== undefined"
          :label="String(net(selected).status)"
          size="xs"
          :color="httpStatusColor(net(selected).status!)"
          variant="soft"
        />
        <span class="type-item-title min-w-0 flex-1 truncate text-toned">
          {{ shortPath(net(selected).url, 1) }}
        </span>
      </template>
      <template #actions>
        <UTooltip text="Pin to chat">
          <UButton
            icon="i-lucide-pin"
            size="xs"
            variant="ghost"
            color="neutral"
            aria-label="Pin to chat"
            @click="contextCardsStore.add(insightToContextCard(selected))"
          />
        </UTooltip>
      </template>

      <p class="type-micro break-all font-mono leading-relaxed text-info">
        {{ net(selected).url }}
      </p>
      <pre
        v-if="net(selected).failureText"
        class="type-micro whitespace-pre-wrap wrap-break-word rounded-md bg-muted p-2 font-mono text-error"
        >{{ net(selected).failureText }}</pre>
      <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        <template
          v-for="stat in detailStats"
          :key="stat.label"
        >
          <dt class="text-muted">{{ stat.label }}</dt>
          <dd class="tabular-nums text-default">{{ stat.value }}</dd>
        </template>
      </dl>
    </InsightsDetailPane>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { TableColumn, TableRow } from '@nuxt/ui'
import { useInsightsFeedStore, type NetworkStatusFilter } from '@renderer/stores/insightsFeed'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import type { InsightEvent, NetworkDetail } from '@shared/preview/insights'
import PanelHeader from '../_shared/PanelHeader.vue'
import PanelEmpty from '../_shared/PanelEmpty.vue'
import InsightsSearch from './InsightsSearch.vue'
import InsightsDetailPane from './InsightsDetailPane.vue'
import {
  INSIGHTS_ROW_HEIGHT,
  INSIGHTS_TABLE_UI,
  formatBytes,
  httpStatusColor,
  insightToContextCard,
  shortPath
} from './insightFormat'

const STATUS_FILTERS: { value: NetworkStatusFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: '2xx', label: '2xx' },
  { value: '3xx', label: '3xx' },
  { value: '4xx', label: '4xx' },
  { value: '5xx', label: '5xx' },
  { value: 'failed', label: 'Failed' }
]

// Fixed widths for everything but Name, which takes the rest (`table-fixed`).
function fixed(width: string): TableColumn<InsightEvent>['meta'] {
  return { class: { th: width, td: width } }
}

const columns: TableColumn<InsightEvent>[] = [
  { id: 'status', header: 'Status', meta: fixed('w-20') },
  { id: 'method', header: 'Method', meta: fixed('w-22') },
  { id: 'name', header: 'Name' },
  { id: 'type', header: 'Type', meta: fixed('w-28') },
  { id: 'size', header: 'Size', meta: fixed('w-22') },
  { id: 'time', header: 'Time', meta: fixed('w-20') }
]

const feedStore = useInsightsFeedStore()
const contextCardsStore = useContextCardsStore()

const statusFilter = computed<NetworkStatusFilter>({
  get: () => feedStore.networkStatusFilter,
  set: (v) => feedStore.setNetworkStatusFilter(v)
})

// The header search, shared with Console through the store.
const search = computed({
  get: () => feedStore.searchQuery,
  set: (v: string) => feedStore.setSearchQuery(v)
})

/** Network rows only ever hold network details. */
function net(event: InsightEvent): NetworkDetail {
  return event.detail as NetworkDetail
}

const selected = computed(() =>
  feedStore.selectedEvent?.category === 'network' ? feedStore.selectedEvent : null
)

const visibleEvents = computed(() => {
  const base = feedStore.filteredEvents
  if (statusFilter.value === 'all') return base
  return base.filter((e) => {
    const d = net(e)
    if (statusFilter.value === 'failed') return !!d.failed
    const s = d.status
    if (s === undefined) return false
    if (statusFilter.value === '2xx') return s >= 200 && s < 300
    if (statusFilter.value === '3xx') return s >= 300 && s < 400
    if (statusFilter.value === '4xx') return s >= 400 && s < 500
    return s >= 500
  })
})

// Selection is a fill, not a coloured stripe (UTable owns the hover). Failures
// keep a faint tint.
function rowClass(row: TableRow<InsightEvent>): string {
  if (feedStore.selectedEventId === row.original.id) return 'bg-elevated'
  return net(row.original).failed ? 'bg-error/10' : ''
}

function shortMime(mime?: string): string {
  if (!mime) return ''
  const slash = mime.lastIndexOf('/')
  return slash >= 0 ? mime.slice(slash + 1) : mime
}

function formatMs(ms?: number): string {
  return ms === undefined ? '' : `${ms.toFixed(0)}ms`
}

const detailStats = computed(() => {
  const d = selected.value ? net(selected.value) : null
  if (!d) return []
  return [
    { label: 'Duration', value: formatMs(d.durationMs) },
    { label: 'Size', value: formatBytes(d.sizeBytes) },
    { label: 'Type', value: d.mimeType ?? '' }
  ].filter((stat) => stat.value)
})
</script>
