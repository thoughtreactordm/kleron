<template>
  <div>
    <InventoryList
      title="Installed models"
      description="Star a model to make it the default."
      :groups="groups"
      :columns="columns"
      :search-text="(r) => r.id"
      refresh-label="Refresh list"
      counted
      :refreshing="installedLoading"
      :loading="installedLoading && !installed.length"
      :error="
        installedError
          ? {
              title: `Couldn't list installed models`,
              description: 'Check that Ollama is running and the server URL is right.'
            }
          : null
      "
      :empty="EMPTY"
      @refresh="ollama.listInstalled()"
    >
      <template #add-row>
        <div class="flex items-center gap-2">
          <UInput
            v-model="pullInput"
            placeholder="Pull a model…"
            size="sm"
            class="flex-1 font-mono"
            aria-label="Model to pull, e.g. qwen2.5-coder:7b"
            @keydown.enter="pullSubmit"
          />
          <UButton
            label="Pull"
            icon="i-lucide-download"
            size="sm"
            :disabled="!pullInput.trim()"
            @click="pullSubmit"
          />
          <UButton
            label="Browse ↗"
            size="sm"
            variant="ghost"
            color="neutral"
            @click="ollama.openExternal(LIBRARY_URL)"
          />
        </div>
      </template>

      <template #icon-cell="{ row }">
        <div class="flex size-5 items-center justify-center">
          <StatusDot
            v-if="row.original.pull"
            :status="row.original.pull.status === 'error' ? 'failed' : 'busy'"
            :label="row.original.pull.status === 'error' ? 'Pull failed' : 'Pulling'"
          />
          <UIcon
            v-else
            name="i-lucide-box"
            class="size-5 text-muted"
          />
        </div>
      </template>

      <template #name-cell="{ row }">
        <div class="min-w-0">
          <p class="truncate font-mono text-sm">{{ row.original.id }}</p>
          <div
            v-if="row.original.pull?.status === 'pulling'"
            class="mt-1 flex items-center gap-2"
          >
            <UProgress
              :model-value="pullPercent(row.original.pull)"
              size="xs"
              class="flex-1"
            />
            <span class="shrink-0 text-xs text-muted tabular-nums">
              {{ pullLabel(row.original.pull) }}
            </span>
          </div>
          <p
            v-else-if="row.original.pull"
            class="truncate text-xs text-error"
          >
            {{ row.original.pull.error ?? 'The pull failed.' }}
          </p>
          <p
            v-else
            class="truncate text-xs text-muted"
          >
            {{ rowDetails(row.original) }}
          </p>
        </div>
      </template>

      <template #control-cell="{ row }">
        <div class="flex items-center justify-end gap-1">
          <UButton
            v-if="row.original.pull?.status === 'pulling'"
            label="Stop"
            icon="i-lucide-square"
            size="sm"
            variant="soft"
            color="error"
            @click="ollama.abortPull(row.original.id)"
          />
          <UButton
            v-else-if="row.original.pull"
            label="Retry"
            icon="i-lucide-rotate-cw"
            size="sm"
            variant="soft"
            color="neutral"
            @click="retry(row.original.id)"
          />
          <UTooltip
            v-else
            :text="row.original.id === defaultModel ? 'Default model' : 'Make default'"
          >
            <UButton
              icon="i-lucide-star"
              size="sm"
              variant="ghost"
              :color="row.original.id === defaultModel ? 'warning' : 'neutral'"
              :class="
                row.original.id === defaultModel
                  ? '[&_svg]:fill-current'
                  : 'text-muted hover:text-default'
              "
              :aria-label="
                row.original.id === defaultModel
                  ? `${row.original.id} is the default model`
                  : `Make ${row.original.id} the default model`
              "
              @click="setDefault(row.original.id)"
            />
          </UTooltip>
          <UDropdownMenu
            v-if="row.original.pull?.status !== 'pulling'"
            :items="menuItems(row.original)"
            :content="{ align: 'end' }"
          >
            <UButton
              icon="i-lucide-ellipsis"
              variant="ghost"
              color="neutral"
              size="sm"
              :aria-label="`${row.original.id} actions`"
            />
          </UDropdownMenu>
        </div>
      </template>
    </InventoryList>

    <!-- IN6: deleting can't be undone (the model has to be downloaded again), so confirm. -->
    <UModal
      v-model:open="deleteOpen"
      title="Delete model"
    >
      <template #body>
        <p class="text-sm">
          Remove <span class="font-mono">{{ deleteTarget }}</span> from this machine? Using it again
          means downloading it again.
        </p>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton
            label="Cancel"
            variant="ghost"
            color="neutral"
            @click="deleteOpen = false"
          />
          <UButton
            label="Delete"
            icon="i-lucide-trash-2"
            color="error"
            :loading="deleting"
            @click="confirmDelete"
          />
        </div>
      </template>
    </UModal>

    <OllamaModelRuntimeModal
      v-if="runtimeTarget"
      v-model:open="runtimeOpen"
      :model="runtimeTarget"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import type { OllamaPullProgress } from '@shared/ollamaRegistry'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import type { InventoryEmpty, InventoryGroup } from '@renderer/composables/useInventoryList'
import { useSettingsStore } from '@renderer/stores/settings'
import { notifyError } from '@renderer/utils/notifyError'
import InventoryList from './InventoryList.vue'
import StatusDot from './StatusDot.vue'
import OllamaModelRuntimeModal from './OllamaModelRuntimeModal.vue'
import {
  describeOllamaModelProfile,
  normalizeOllamaModelProfiles,
  ollamaModelKey
} from '@shared/ollamaRuntime'

const ollama = useOllamaModels()
const settingsStore = useSettingsStore()
const { installed, installedLoading, installedError, pulls } = ollama

const LIBRARY_URL = 'https://ollama.com/library'

onMounted(() => void ollama.listInstalled())

type PullState = (typeof pulls)[string]

interface ModelRow {
  /** The model name as Ollama lists it, or as typed for a pull that hasn't landed yet. */
  id: string
  size?: number
  modifiedAt?: string
  pull?: PullState
}

const EMPTY: InventoryEmpty = { icon: 'i-lucide-box', title: 'No models installed' }

/** Pull state for an installed model, whichever way the pull named it. */
function pullFor(name: string): PullState | undefined {
  return pulls[name] ?? (name.endsWith(':latest') ? pulls[name.slice(0, -7)] : undefined)
}

const groups = computed<InventoryGroup<ModelRow>[]>(() => {
  const rows: ModelRow[] = installed.value.map((m) => ({
    id: m.name,
    size: m.size,
    modifiedAt: m.modified_at,
    pull: pullFor(m.name)
  }))
  // A pull shows as a row straight away; new models sit on top, under the pull input.
  const pending = Object.keys(pulls)
    .filter((name) => !ollama.isInstalled(name))
    .map((name): ModelRow => ({ id: name, pull: pulls[name] }))
  return [
    {
      id: 'installed',
      items: [...pending, ...rows],
      // Under a load error the list isn't known to be empty.
      empty: installedError.value
        ? undefined
        : { ...EMPTY, description: 'Pull one above, or browse the Ollama library.' }
    }
  ]
})

const columns: TableColumn<ModelRow>[] = [
  { id: 'icon', meta: { class: { td: 'w-10 pr-0' } } },
  { id: 'name' },
  { id: 'control', meta: { class: { td: 'text-right' } } }
]

const defaultModel = computed(() => settingsStore.get('ollama.model') as string)

function setDefault(name: string): void {
  settingsStore.set('ollama.model', name).catch((error: unknown) => {
    notifyError({ title: `Couldn't make ${name} the default model`, error })
  })
}

function menuItems(row: ModelRow): DropdownMenuItem[] {
  const items: DropdownMenuItem[] = []
  if (row.pull?.status === 'error') {
    items.push({
      label: 'Dismiss',
      icon: 'i-lucide-x',
      onSelect: () => ollama.dismissPullError(row.id)
    })
  }
  if (row.size !== undefined) {
    items.push(
      {
        label: 'Runtime…',
        icon: 'i-lucide-sliders-horizontal',
        onSelect: () => openRuntime(row.id)
      },
      { label: 'Update', icon: 'i-lucide-arrow-down-to-line', onSelect: () => ollama.pull(row.id) },
      {
        label: 'Delete',
        icon: 'i-lucide-trash-2',
        color: 'error',
        onSelect: () => askDelete(row.id)
      }
    )
  }
  return items
}

// ── Pull ────────────────────────────────────────────────────────────────────

const pullInput = ref('')

function pullSubmit(): void {
  const target = pullInput.value.trim()
  if (!target) return
  pullInput.value = ''
  retry(target)
}

/** The row shows progress or the error from here on, so the promise needs no handler. */
function retry(name: string): void {
  void ollama.pull(name)
}

/** 0–100, or null while Ollama hasn't reported a size (indeterminate bar). */
function pullPercent(pull: PullState): number | null {
  const p = pull.progress
  return p && p.fraction >= 0 ? Math.round(p.fraction * 100) : null
}

/** "4.1 / 6.7 GB · 61%", or Ollama's own step ("pulling manifest") before sizes arrive. */
function pullLabel(pull: PullState): string {
  const p: OllamaPullProgress | null = pull.progress
  if (!p) return 'Starting…'
  if (p.fraction < 0 || !p.total) return p.status || 'Starting…'
  const gb = p.total >= 1024 ** 3
  const unit = gb ? 1024 ** 3 : 1024 ** 2
  const n = (b: number): string => (b / unit).toFixed(gb ? 1 : 0)
  return `${n(p.received)} / ${n(p.total)} ${gb ? 'GB' : 'MB'} · ${Math.round(p.fraction * 100)}%`
}

// ── Rows ────────────────────────────────────────────────────────────────────

// ── Runtime profiles (`ollama.modelProfiles`) ───────────────────────────────

const runtimeOpen = ref(false)
const runtimeTarget = ref('')

function openRuntime(model: string): void {
  runtimeTarget.value = model
  runtimeOpen.value = true
}

const profiles = computed(() =>
  normalizeOllamaModelProfiles(settingsStore.get('ollama.modelProfiles'))
)

/** The size and date line, plus what the model's runtime profile changes. */
function rowDetails(row: ModelRow): string {
  const runtime = describeOllamaModelProfile(profiles.value[ollamaModelKey(row.id)])
  const base = details(row)
  if (runtime.length === 0) return base
  return [base, `runtime: ${runtime.join(', ')}`].filter(Boolean).join(' · ')
}

function details(row: ModelRow): string {
  const parts: string[] = []
  if (row.size !== undefined) parts.push(formatBytes(row.size))
  if (row.modifiedAt) parts.push(formatModified(row.modifiedAt))
  return parts.join(' · ')
}

function formatBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`
  return `${(n / 1024 ** 2).toFixed(0)} MB`
}

function formatModified(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date)
}

// ── Delete ──────────────────────────────────────────────────────────────────

const deleteOpen = ref(false)
const deleteTarget = ref('')
const deleting = ref(false)

function askDelete(name: string): void {
  deleteTarget.value = name
  deleteOpen.value = true
}

async function confirmDelete(): Promise<void> {
  deleting.value = true
  const name = deleteTarget.value
  try {
    if (!(await ollama.deleteModel(name))) {
      throw new Error('Ollama did not delete it. Check that Ollama is running, then try again.')
    }
    deleteOpen.value = false
  } catch (error) {
    notifyError({ title: `Couldn't delete ${name}`, error })
  } finally {
    deleting.value = false
  }
}
</script>
