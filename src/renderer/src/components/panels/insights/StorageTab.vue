<template>
  <div class="h-full flex flex-col overflow-hidden">
    <!-- Storage area, key filter and tools: one header, sized like Settings'. -->
    <PanelHeader>
      <div class="flex min-w-0 flex-1 items-center gap-2">
        <UTabs
          v-model="storageType"
          :items="STORAGE_ITEMS"
          :content="false"
          variant="pill"
          size="xs"
          class="shrink-0"
        />
        <InsightsSearch
          v-model="search"
          placeholder="Filter keys…"
        />
      </div>
      <template #actions>
        <UTooltip text="Refresh">
          <UButton
            icon="i-tabler-refresh"
            size="xs"
            variant="ghost"
            color="neutral"
            aria-label="Refresh"
            :loading="loading"
            @click="loadEntries()"
          />
        </UTooltip>
        <UTooltip text="Add entry">
          <UButton
            icon="i-tabler-plus"
            size="xs"
            :variant="showAddForm ? 'soft' : 'ghost'"
            :color="showAddForm ? 'primary' : 'neutral'"
            aria-label="Add entry"
            @click="showAddForm = !showAddForm"
          />
        </UTooltip>
        <!-- Two-step: the first click arms it for 3s, the second clears. -->
        <UTooltip
          :text="confirmClear ? `Click again to clear ${storageType}` : `Clear ${storageType}`"
        >
          <UButton
            icon="i-tabler-trash"
            size="xs"
            :label="confirmClear ? 'Clear?' : undefined"
            :variant="confirmClear ? 'soft' : 'ghost'"
            :color="confirmClear ? 'error' : 'neutral'"
            :aria-label="`Clear ${storageType}`"
            :disabled="entries.length === 0"
            @click="confirmClear ? clearAll() : startClearConfirm()"
          />
        </UTooltip>
      </template>
    </PanelHeader>

    <UAlert
      v-if="error"
      color="error"
      variant="subtle"
      icon="i-tabler-alert-circle"
      title="Could not read storage"
      description="The Browser session may have ended."
      :actions="[{ label: 'Retry', color: 'error', variant: 'soft', onClick: () => loadEntries() }]"
      class="m-2 w-auto shrink-0"
    />

    <div
      v-if="showAddForm"
      class="shrink-0 space-y-2 border-b border-default p-4"
    >
      <UInput
        v-model="newKey"
        aria-label="Key"
        placeholder="Key"
        size="sm"
        class="w-full"
        :ui="{ base: 'font-mono' }"
        @keydown.enter="addEntry"
      />
      <UTextarea
        v-model="newValue"
        aria-label="Value"
        placeholder="Value"
        :rows="3"
        size="sm"
        class="w-full"
        :ui="{ base: 'font-mono' }"
      />
      <div class="flex justify-end gap-1">
        <UButton
          size="xs"
          label="Cancel"
          variant="ghost"
          color="neutral"
          @click="cancelAdd"
        />
        <UButton
          size="xs"
          label="Add"
          :disabled="!newKey.trim()"
          @click="addEntry"
        />
      </div>
    </div>

    <!-- Outside the table, not its #empty slot: a table cell never fills the
         panel, so PanelEmpty couldn't centre itself in one. -->
    <PanelEmpty
      v-if="filteredEntries.length === 0 && !loading"
      icon="i-tabler-database"
      :title="entries.length ? 'No matching keys' : `No entries in ${storageType}`"
      :description="entries.length ? 'Try another filter.' : undefined"
    >
      <template
        v-if="!entries.length && !error"
        #action
      >
        <UButton
          label="Add entry"
          icon="i-tabler-plus"
          size="sm"
          variant="soft"
          color="neutral"
          @click="showAddForm = true"
        />
      </template>
    </PanelEmpty>
    <UTable
      v-else
      :data="filteredEntries"
      :columns="columns"
      :get-row-id="(entry: StorageEntry) => entry.key"
      :loading="loading && entries.length === 0"
      sticky
      :meta="{ class: { tr: rowClass } }"
      class="min-h-0 flex-1"
      :ui="INSIGHTS_TABLE_UI"
      @select="(_e: Event, row: TableRow<StorageEntry>) => selectEntry(row.original)"
    >
      <template #key-cell="{ row }">
        <span class="block truncate font-mono text-default">{{ row.original.key }}</span>
      </template>
      <template #value-cell="{ row }">
        <span class="block truncate font-mono text-muted">{{ row.original.value }}</span>
      </template>
      <template #size-cell="{ row }">
        <div class="flex items-center justify-end gap-1">
          <span class="tabular-nums text-muted">{{ formatBytes(row.original.size) }}</span>
          <UTooltip text="Delete entry">
            <UButton
              icon="i-tabler-x"
              size="2xs"
              variant="ghost"
              color="neutral"
              aria-label="Delete entry"
              class="opacity-0 transition-opacity group-hover/row:opacity-100 focus-visible:opacity-100"
              @click.stop="deleteEntry(row.original.key)"
            />
          </UTooltip>
        </div>
      </template>
    </UTable>

    <InsightsDetailPane
      v-if="selectedEntry"
      @close="selectedKey = null"
    >
      <template #title>
        <span class="type-item-title min-w-0 flex-1 truncate font-mono text-toned">
          {{ selectedEntry.key }}
        </span>
      </template>
      <template #actions>
        <UButton
          size="xs"
          label="Save"
          icon="i-tabler-device-floppy"
          variant="soft"
          @click="saveEdit"
        />
      </template>
      <UTextarea
        v-model="editValue"
        aria-label="Value"
        :rows="6"
        size="sm"
        autoresize
        class="w-full"
        :ui="{ base: 'font-mono' }"
      />
    </InsightsDetailPane>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onScopeDispose } from 'vue'
import { useInsightsFeedStore, type StorageType } from '@renderer/stores/insightsFeed'
import type { TableColumn, TableRow } from '@nuxt/ui'
import { notifyError } from '@renderer/utils/notifyError'
import PanelHeader from '../_shared/PanelHeader.vue'
import PanelEmpty from '../_shared/PanelEmpty.vue'
import InsightsSearch from './InsightsSearch.vue'
import InsightsDetailPane from './InsightsDetailPane.vue'
import { INSIGHTS_TABLE_UI, formatBytes } from './insightFormat'

interface StorageEntry {
  key: string
  value: string
  size: number
}

const props = defineProps<{
  activeSessionId: string | null
  activeTabId?: string | null
}>()

const feedStore = useInsightsFeedStore()

const STORAGE_ITEMS: { label: string; value: StorageType }[] = [
  { label: 'Local', value: 'localStorage' },
  { label: 'Session', value: 'sessionStorage' }
]

const columns: TableColumn<StorageEntry>[] = [
  { id: 'key', header: 'Key', meta: { class: { th: 'w-1/3', td: 'w-1/3' } } },
  { id: 'value', header: 'Value' },
  { id: 'size', header: 'Size', meta: { class: { th: 'w-20 text-end', td: 'w-20' } } }
]

const storageType = computed<StorageType>({
  get: () => feedStore.storageType,
  set: (v) => feedStore.setStorageType(v)
})
const entries = ref<StorageEntry[]>([])
const loading = ref(false)
const error = ref(false)
let loadSeq = 0
const search = computed({
  get: () => feedStore.storageSearch,
  set: (v: string) => feedStore.setStorageSearch(v)
})
const selectedKey = ref<string | null>(null)
const editValue = ref('')
let unedited = ''

const showAddForm = ref(false)
const newKey = ref('')
const newValue = ref('')

const confirmClear = ref(false)
let clearTimer: ReturnType<typeof setTimeout> | null = null

const filteredEntries = computed(() => {
  if (!search.value) return entries.value
  const q = search.value.toLowerCase()
  return entries.value.filter((e) => e.key.toLowerCase().includes(q))
})

const selectedEntry = computed(() => entries.value.find((e) => e.key === selectedKey.value) ?? null)

// Selection is a fill, not a coloured stripe (UTable owns the hover). `group/row`
// reveals the row's delete button on hover.
function rowClass(row: TableRow<StorageEntry>): string {
  return selectedKey.value === row.original.key ? 'group/row bg-elevated' : 'group/row'
}

/** Report a failed edit; the list itself stays as it was. */
function reportFailure(title: string, err: unknown): void {
  notifyError({
    title,
    error: err,
    description: 'The Browser session may have ended. Reload the Browser and try again.'
  })
}

function tryPrettyPrint(value: string): string {
  try {
    const parsed = JSON.parse(value)
    // Show the raw text when parsing would change it, as it rounds long numbers.
    return JSON.stringify(parsed) === value ? JSON.stringify(parsed, null, 2) : value
  } catch {
    return value
  }
}

async function loadEntries(): Promise<void> {
  const sessionId = props.activeSessionId
  if (!sessionId) return

  const api = window.kleron?.preview
  if (!api) return

  const seq = ++loadSeq
  loading.value = true
  error.value = false

  try {
    const result = await api.evaluate<string>(sessionId, {
      expression: `JSON.stringify(Object.entries(${storageType.value}))`
    })
    if (seq !== loadSeq) return
    const pairs: [string, string][] = JSON.parse(result.result)
    entries.value = pairs.map(([key, value]) => ({
      key,
      value,
      size: new Blob([value]).size
    }))
  } catch {
    if (seq !== loadSeq) return
    error.value = true
    entries.value = []
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

function selectEntry(entry: StorageEntry): void {
  if (selectedKey.value === entry.key) {
    selectedKey.value = null
    return
  }
  selectedKey.value = entry.key
  unedited = tryPrettyPrint(entry.value)
  editValue.value = unedited
}

async function saveEdit(): Promise<void> {
  const sessionId = props.activeSessionId
  const key = selectedKey.value
  if (!sessionId || !key) return
  if (editValue.value === unedited) {
    selectedKey.value = null
    return
  }

  const api = window.kleron?.preview
  if (!api) return

  try {
    await api.evaluate(sessionId, {
      expression: `${storageType.value}.setItem(${JSON.stringify(key)}, ${JSON.stringify(editValue.value)})`
    })
    selectedKey.value = null
    await loadEntries()
  } catch (err) {
    reportFailure(`Couldn't save ${key}`, err)
  }
}

async function deleteEntry(key: string): Promise<void> {
  const sessionId = props.activeSessionId
  if (!sessionId) return

  const api = window.kleron?.preview
  if (!api) return

  try {
    await api.evaluate(sessionId, {
      expression: `${storageType.value}.removeItem(${JSON.stringify(key)})`
    })
    if (selectedKey.value === key) selectedKey.value = null
    await loadEntries()
  } catch (err) {
    reportFailure(`Couldn't delete ${key}`, err)
  }
}

function startClearConfirm(): void {
  if (clearTimer) clearTimeout(clearTimer)
  confirmClear.value = true
  clearTimer = setTimeout(() => {
    confirmClear.value = false
  }, 3000)
}

async function clearAll(): Promise<void> {
  confirmClear.value = false
  if (clearTimer) {
    clearTimeout(clearTimer)
    clearTimer = null
  }

  const sessionId = props.activeSessionId
  if (!sessionId) return

  const api = window.kleron?.preview
  if (!api) return

  try {
    await api.evaluate(sessionId, {
      expression: `${storageType.value}.clear()`
    })
    selectedKey.value = null
    await loadEntries()
  } catch (err) {
    reportFailure(`Couldn't clear ${storageType.value}`, err)
  }
}

async function addEntry(): Promise<void> {
  const sessionId = props.activeSessionId
  const key = newKey.value.trim()
  if (!sessionId || !key) return

  const api = window.kleron?.preview
  if (!api) return

  try {
    await api.evaluate(sessionId, {
      expression: `${storageType.value}.setItem(${JSON.stringify(key)}, ${JSON.stringify(newValue.value)})`
    })
    cancelAdd()
    await loadEntries()
  } catch (err) {
    reportFailure(`Couldn't add ${key}`, err)
  }
}

function cancelAdd(): void {
  showAddForm.value = false
  newKey.value = ''
  newValue.value = ''
}

watch(storageType, () => {
  selectedKey.value = null
  entries.value = []
  loadEntries()
})

watch([() => props.activeSessionId, () => props.activeTabId], () => {
  selectedKey.value = null
  entries.value = []
  loadEntries()
})

watch(
  () => feedStore.storageRefreshes,
  () => loadEntries()
)

onMounted(() => {
  loadEntries()
})

onScopeDispose(() => {
  if (clearTimer) clearTimeout(clearTimer)
})

const api = window.kleron?.preview
if (api) {
  const unsub = api.onSessionNavigated((event) => {
    if (event.sessionId !== props.activeSessionId) return
    loadEntries()
  })
  onScopeDispose(() => unsub())
}
</script>
