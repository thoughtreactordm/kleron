<template>
  <div class="h-full flex flex-col overflow-hidden">
    <!-- Error banner -->
    <div
      v-if="error"
      class="bg-red-500/10 border border-red-500/30 text-red-400 text-xs p-2 rounded mx-2 mt-2 shrink-0"
    >
      Could not read storage — preview session may have ended
    </div>

    <!-- Sub-tabs: localStorage / sessionStorage -->
    <div class="flex items-center gap-1 px-2 pt-2 pb-1 shrink-0">
      <button
        v-for="tab in storageTabs"
        :key="tab"
        class="px-2 py-0.5 rounded-full text-[10px] font-medium transition-colors"
        :class="
          storageType === tab
            ? 'bg-neutral-700 text-neutral-200'
            : 'text-neutral-500 hover:text-neutral-400'
        "
        @click="storageType = tab"
      >
        {{ tab }}
      </button>
    </div>

    <!-- Toolbar -->
    <div class="flex items-center gap-1 px-2 py-1 shrink-0">
      <UButton
        icon="i-lucide-refresh-cw"
        size="xs"
        variant="ghost"
        color="neutral"
        :loading="loading"
        @click="loadEntries()"
      />
      <UButton
        icon="i-lucide-plus"
        size="xs"
        variant="ghost"
        color="neutral"
        @click="showAddForm = !showAddForm"
      />
      <UButton
        v-if="!confirmClear"
        icon="i-lucide-trash-2"
        size="xs"
        variant="ghost"
        color="neutral"
        :disabled="entries.length === 0"
        @click="startClearConfirm"
      />
      <UButton
        v-else
        size="xs"
        variant="soft"
        color="error"
        label="Are you sure?"
        @click="clearAll"
      />
      <div class="flex-1" />
      <UInput
        v-model="search"
        placeholder="Filter keys..."
        size="xs"
        class="w-36"
        icon="i-lucide-search"
      />
    </div>

    <!-- Add entry form -->
    <div
      v-if="showAddForm"
      class="border-b border-neutral-800 px-2 py-2 space-y-1.5 shrink-0"
    >
      <UInput
        v-model="newKey"
        placeholder="Key"
        size="xs"
        class="font-mono"
      />
      <UTextarea
        v-model="newValue"
        placeholder="Value"
        :rows="3"
        class="font-mono text-xs"
      />
      <div class="flex items-center gap-1">
        <UButton
          size="xs"
          label="Save"
          color="primary"
          :disabled="!newKey.trim()"
          @click="addEntry"
        />
        <UButton
          size="xs"
          label="Cancel"
          variant="ghost"
          color="neutral"
          @click="cancelAdd"
        />
      </div>
    </div>

    <!-- Loading spinner -->
    <div
      v-if="loading && entries.length === 0"
      class="flex-1 flex items-center justify-center"
    >
      <UIcon
        name="i-lucide-loader-2"
        class="size-5 text-neutral-500 animate-spin"
      />
    </div>

    <!-- Empty state -->
    <div
      v-else-if="entries.length === 0 && !loading"
      class="flex-1 flex flex-col items-center justify-center gap-2 text-neutral-500"
    >
      <UIcon
        name="i-lucide-database"
        class="size-6"
      />
      <p class="text-xs">No entries in {{ storageType }}</p>
      <p class="text-[10px] text-neutral-600">Click + to add one</p>
    </div>

    <!-- Table -->
    <template v-else>
      <div class="flex-1 overflow-y-auto min-h-0">
        <!-- Header -->
        <div
          class="sticky top-0 z-10 grid grid-cols-[1fr_2fr_auto] gap-2 px-3 py-1 bg-neutral-800/50 border-b border-neutral-700"
        >
          <span class="text-[10px] uppercase tracking-widest text-neutral-500 font-semibold"
            >Key</span
          >
          <span class="text-[10px] uppercase tracking-widest text-neutral-500 font-semibold"
            >Value</span
          >
          <span
            class="text-[10px] uppercase tracking-widest text-neutral-500 font-semibold w-14 text-right"
            >Size</span
          >
        </div>

        <!-- Rows -->
        <div
          v-for="entry in filteredEntries"
          :key="entry.key"
          class="grid grid-cols-[1fr_2fr_auto] gap-2 px-3 py-1.5 items-center group cursor-pointer transition-colors"
          :class="
            selectedKey === entry.key
              ? 'bg-neutral-700/60 border-l-2 border-l-primary-500'
              : 'border-b border-neutral-800/50 hover:bg-neutral-800/60'
          "
          @click="selectEntry(entry)"
        >
          <span class="font-mono text-xs text-neutral-200 truncate">{{ entry.key }}</span>
          <span class="font-mono text-xs text-neutral-400 truncate">{{
            truncate(entry.value, 80)
          }}</span>
          <div class="flex items-center gap-1 w-14 justify-end">
            <span class="text-[10px] text-neutral-500 tabular-nums">{{
              formatBytes(entry.size)
            }}</span>
            <UButton
              icon="i-lucide-x"
              size="2xs"
              variant="ghost"
              color="neutral"
              class="opacity-0 group-hover:opacity-100 transition-opacity"
              @click.stop="deleteEntry(entry.key)"
            />
          </div>
        </div>
      </div>
    </template>

    <!-- Inline editor -->
    <div
      v-if="selectedKey !== null && selectedEntry"
      class="border-t border-neutral-700 shrink-0 flex flex-col"
    >
      <div class="flex items-center justify-between px-3 py-1.5 bg-neutral-800/80">
        <span class="font-mono text-[10px] text-neutral-400 truncate">{{ selectedKey }}</span>
        <div class="flex items-center gap-1">
          <UButton
            size="xs"
            label="Save"
            color="primary"
            @click="saveEdit"
          />
          <UButton
            size="xs"
            label="Cancel"
            variant="ghost"
            color="neutral"
            @click="selectedKey = null"
          />
        </div>
      </div>
      <UTextarea
        v-model="editValue"
        :rows="6"
        class="font-mono text-xs bg-neutral-900"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onScopeDispose } from 'vue'

interface StorageEntry {
  key: string
  value: string
  size: number
}

const props = defineProps<{
  activeSessionId: string | null
}>()

const storageTabs = ['localStorage', 'sessionStorage'] as const
type StorageType = (typeof storageTabs)[number]

const storageType = ref<StorageType>('localStorage')
const entries = ref<StorageEntry[]>([])
const loading = ref(false)
const error = ref(false)
const search = ref('')
const selectedKey = ref<string | null>(null)
const editValue = ref('')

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

function truncate(s: string, max: number): string {
  return s.length <= max ? s : s.slice(0, max - 1) + '…'
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`
}

function tryPrettyPrint(value: string): string {
  try {
    const parsed = JSON.parse(value)
    return JSON.stringify(parsed, null, 2)
  } catch {
    return value
  }
}

async function loadEntries(): Promise<void> {
  const sessionId = props.activeSessionId
  if (!sessionId) return

  const api = window.allurbase?.builder
  if (!api) return

  loading.value = true
  error.value = false

  try {
    const result = await api.evaluate<string>(sessionId, {
      expression: `JSON.stringify(Object.entries(${storageType.value}))`
    })
    const pairs: [string, string][] = JSON.parse(result.result)
    entries.value = pairs.map(([key, value]) => ({
      key,
      value,
      size: new Blob([value]).size
    }))
  } catch {
    error.value = true
    entries.value = []
  } finally {
    loading.value = false
  }
}

function selectEntry(entry: StorageEntry): void {
  if (selectedKey.value === entry.key) {
    selectedKey.value = null
    return
  }
  selectedKey.value = entry.key
  editValue.value = tryPrettyPrint(entry.value)
}

async function saveEdit(): Promise<void> {
  const sessionId = props.activeSessionId
  const key = selectedKey.value
  if (!sessionId || !key) return

  const api = window.allurbase?.builder
  if (!api) return

  try {
    await api.evaluate(sessionId, {
      expression: `${storageType.value}.setItem(${JSON.stringify(key)}, ${JSON.stringify(editValue.value)})`
    })
    selectedKey.value = null
    await loadEntries()
  } catch {
    error.value = true
  }
}

async function deleteEntry(key: string): Promise<void> {
  const sessionId = props.activeSessionId
  if (!sessionId) return

  const api = window.allurbase?.builder
  if (!api) return

  try {
    await api.evaluate(sessionId, {
      expression: `${storageType.value}.removeItem(${JSON.stringify(key)})`
    })
    if (selectedKey.value === key) selectedKey.value = null
    await loadEntries()
  } catch {
    error.value = true
  }
}

function startClearConfirm(): void {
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

  const api = window.allurbase?.builder
  if (!api) return

  try {
    await api.evaluate(sessionId, {
      expression: `${storageType.value}.clear()`
    })
    selectedKey.value = null
    await loadEntries()
  } catch {
    error.value = true
  }
}

async function addEntry(): Promise<void> {
  const sessionId = props.activeSessionId
  const key = newKey.value.trim()
  if (!sessionId || !key) return

  const api = window.allurbase?.builder
  if (!api) return

  try {
    await api.evaluate(sessionId, {
      expression: `${storageType.value}.setItem(${JSON.stringify(key)}, ${JSON.stringify(newValue.value)})`
    })
    cancelAdd()
    await loadEntries()
  } catch {
    error.value = true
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

watch(
  () => props.activeSessionId,
  () => {
    selectedKey.value = null
    entries.value = []
    loadEntries()
  }
)

onMounted(() => {
  loadEntries()
})

// Auto-refresh on navigation
const api = window.allurbase?.builder
if (api) {
  const unsub = api.onSessionNavigated(() => {
    loadEntries()
  })
  onScopeDispose(() => unsub())
}
</script>
