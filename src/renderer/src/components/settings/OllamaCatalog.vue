<template>
  <div class="space-y-3">
    <UFormField
      label="Fetch any Ollama model"
      description="A name such as qwen3:8b, or an ollama.com address. You see what it is before anything downloads."
      :error="nameError || undefined"
    >
      <div class="flex items-center gap-2">
        <UInput
          v-model="nameInput"
          placeholder="qwen3:8b"
          class="w-64 font-mono"
          aria-label="Model to fetch"
          @keydown.enter.prevent="submitName"
        />
        <UButton
          label="Check"
          icon="i-tabler-search"
          size="sm"
          :disabled="!nameInput.trim()"
          @click="submitName"
        />
      </div>
    </UFormField>
    <div class="flex flex-wrap items-center gap-2">
      <UInput
        v-model="search"
        icon="i-tabler-search"
        placeholder="Search models"
        size="sm"
        class="w-56"
        aria-label="Search the catalog"
      />
      <div
        role="group"
        aria-label="Filter the catalog"
        class="flex flex-wrap gap-2"
      >
        <UButton
          v-for="f in FILTERS"
          :key="f.id"
          :label="f.label"
          size="xs"
          :variant="active.includes(f.id) ? 'soft' : 'outline'"
          :color="active.includes(f.id) ? 'primary' : 'neutral'"
          :aria-pressed="active.includes(f.id)"
          @click="toggle(f.id)"
        />
      </div>
      <UButton
        icon="i-tabler-refresh"
        size="sm"
        variant="ghost"
        color="neutral"
        aria-label="Refresh the catalog"
        class="ms-auto"
        :loading="loading"
        @click="load({ force: true })"
      />
    </div>
    <UTable
      v-model:sorting="sorting"
      v-model:expanded="expanded"
      :data="rows"
      :columns="COLUMNS"
      :get-row-id="(r: CatalogRow) => r.id"
      :meta="ROW_META"
      :loading="loading && !catalog"
      :empty="loading ? 'Reading your models…' : 'No models match.'"
      :ui="{
        root: 'fx-card rounded-lg ring ring-default',
        th: 'px-1.5 py-2 text-xs',
        td: 'px-1.5 py-2.5 text-xs whitespace-normal break-words'
      }"
    >
      <template
        v-for="id in SORTABLE"
        :key="id"
        #[`${id}-header`]="{ column }"
      >
        <UButton
          :label="HEADERS[id]"
          size="xs"
          variant="ghost"
          color="neutral"
          :trailing-icon="sortOf(id).icon"
          :aria-label="sortOf(id).label"
          @click="column.toggleSorting(column.getIsSorted() === 'asc')"
        />
      </template>
      <template #expand-cell="{ row }">
        <UButton
          size="xs"
          variant="ghost"
          color="neutral"
          :icon="row.getIsExpanded() ? 'i-tabler-chevron-down' : 'i-tabler-chevron-right'"
          :aria-label="`${row.getIsExpanded() ? 'Hide' : 'Show'} details for ${row.original.id}`"
          @click="row.toggleExpanded()"
        />
      </template>
      <template #id-cell="{ row }">
        <p
          class="font-mono"
          :data-model="row.original.id"
          tabindex="-1"
        >
          {{ row.original.id }}
        </p>
        <div class="mt-1 flex flex-wrap gap-1">
          <UBadge
            v-for="badge in badgesOf(row.original)"
            :key="badge.label"
            :label="badge.label"
            :color="badge.color"
            variant="subtle"
            size="sm"
          />
        </div>
      </template>
      <template #band-cell="{ row }">
        <UBadge
          :label="BAND_LABELS[bandOf(row.original)]"
          :color="BAND_COLORS[bandOf(row.original)]"
          variant="subtle"
          size="sm"
        />
      </template>
      <template #speed-cell="{ row }">
        <template v-if="speedOf(row.original)">
          <span class="whitespace-nowrap tabular-nums">{{ speedOf(row.original)?.tps }} tok/s</span>
          <p class="text-muted">{{ speedOf(row.original)?.kind }}</p>
        </template>
        <span
          v-else
          class="text-muted"
        >
          Not known
        </span>
      </template>
      <template #size-cell="{ row }">
        <span class="whitespace-nowrap tabular-nums">{{
          row.original.sizeBytes ? formatGiB(row.original.sizeBytes) : 'Unknown'
        }}</span>
      </template>
      <template #fetch-cell="{ row }">
        <UButton
          v-if="row.original.installed === false"
          :label="isPulling(row.original.id) ? 'Fetching…' : 'Fetch'"
          :aria-label="`${isPulling(row.original.id) ? 'Fetching…' : 'Fetch'} ${row.original.id}`"
          icon="i-tabler-download"
          size="xs"
          variant="soft"
          :loading="isPulling(row.original.id)"
          @click="fetchTarget = row.original.id"
        />
      </template>
      <template #expanded="{ row }">
        <OllamaCatalogDetail :row="row.original" />
      </template>
    </UTable>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { TableColumn } from '@nuxt/ui'
import { formatGiB } from '@shared/catalog/budget'
import { parseModelName } from '@shared/catalog/modelName'
import type { CatalogRow } from '@shared/catalog/types'
import { useOllamaCatalog } from '@renderer/composables/useOllamaCatalog'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import {
  BAND_COLORS,
  BAND_LABELS,
  BAND_RANK,
  badgesOf,
  bandOf,
  speedOf
} from '@renderer/utils/ollamaCatalogText'
import OllamaCatalogDetail from './OllamaCatalogDetail.vue'

type FilterId = 'fits' | 'installed' | 'library' | 'tools'

const { catalog, loading, load, fetchTarget, shownModel } = useOllamaCatalog()
const { isPulling } = useOllamaModels()

const FILTERS: Array<{ id: FilterId; label: string }> = [
  { id: 'fits', label: 'Fits this GPU' },
  { id: 'installed', label: 'Installed' },
  { id: 'library', label: 'In the catalog' },
  { id: 'tools', label: 'Can use tools' }
]
const SORTABLE = ['id', 'band', 'speed', 'size'] as const
const HEADERS = { id: 'Model', band: 'Fit at 8K', speed: 'Speed', size: 'Size' }
/** How each column reads when sorted: ascending, then descending. */
const SORT_ORDERS = {
  id: ['A to Z', 'Z to A'],
  band: ['best fit first', 'worst fit first'],
  speed: ['fastest first', 'slowest first'],
  size: ['smallest first', 'largest first']
}
const COLUMNS: TableColumn<CatalogRow>[] = [
  { id: 'expand' },
  { id: 'id', accessorKey: 'id' },
  { id: 'band', accessorFn: (r) => BAND_RANK[bandOf(r)] },
  { id: 'speed', accessorFn: (r) => -(speedOf(r)?.tps ?? 0) },
  {
    id: 'size',
    accessorFn: (r) => r.sizeBytes ?? 0,
    size: 88,
    minSize: 72
  },
  { id: 'fetch', header: '' }
]

const nameInput = ref('')
const nameError = ref('')
const search = ref('')
const active = ref<FilterId[]>([])
const sorting = ref<Array<{ id: string; desc: boolean }>>([])
const expanded = ref<Record<string, boolean>>({})

const ROW_META = {
  class: {
    tr: (row: { id: string }) => (row.id === shownModel.value?.id ? 'bg-primary/10' : '')
  }
}

watch(
  shownModel,
  (target) => {
    if (!target) return
    search.value = ''
    active.value = []
    expanded.value = { [target.id]: true }
  },
  { immediate: true }
)

const TESTS: Record<FilterId, (r: CatalogRow) => boolean> = {
  fits: (r) => ['perfect', 'good', 'marginal'].includes(bandOf(r)),
  installed: (r) => r.installed === true,
  library: (r) => r.inCatalog,
  tools: (r) => r.capabilities?.tools === true
}

const rows = computed(() =>
  (catalog.value?.rows ?? []).filter(
    (r) =>
      r.id.toLowerCase().includes(search.value.trim().toLowerCase()) &&
      active.value.every((f) => TESTS[f](r))
  )
)

function sortOf(id: (typeof SORTABLE)[number]): { icon: string; label: string } {
  const label = `Sort by ${id === 'band' ? 'fit at 8K' : HEADERS[id].toLowerCase()}`
  const sort = sorting.value.find((s) => s.id === id)
  if (!sort) return { icon: 'i-tabler-arrows-sort', label }
  return {
    icon: sort.desc ? 'i-tabler-sort-descending' : 'i-tabler-sort-ascending',
    label: `${label}, now ${SORT_ORDERS[id][sort.desc ? 1 : 0]}`
  }
}

function toggle(id: FilterId): void {
  active.value = active.value.includes(id)
    ? active.value.filter((f) => f !== id)
    : [...active.value, id]
}

function submitName(): void {
  if (!nameInput.value.trim()) return
  const parsed = parseModelName(nameInput.value)
  nameError.value = parsed.ok ? '' : parsed.reason
  if (!parsed.ok) return
  fetchTarget.value = parsed.name
  nameInput.value = ''
}
</script>
