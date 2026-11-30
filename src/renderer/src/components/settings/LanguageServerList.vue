<template>
  <InventoryList
    ref="listRef"
    description="Bundled, found on this machine, or declared in an lsp.json. Turn one off to stop running it."
    :groups="groups"
    :columns="columns"
    :expandable="() => true"
    :search-text="(r) => `${r.id} ${r.languageIds.join(' ')}`"
    refresh-label="Re-read config"
    :refreshing="refreshing"
    :loading="!snapshot"
    :empty="{
      icon: 'i-lucide-server',
      title: 'No language servers',
      description: 'Add one that runs on this machine.'
    }"
    @refresh="reread"
  >
    <template #toolbar>
      <UButton
        label="Add server"
        icon="i-lucide-plus"
        variant="ghost"
        color="neutral"
        size="sm"
        @click="addDraft"
      />
      <UDropdownMenu
        :items="configMenu"
        :content="{ align: 'end' }"
      >
        <UButton
          icon="i-lucide-ellipsis"
          variant="ghost"
          color="neutral"
          size="sm"
          aria-label="lsp.json files"
        />
      </UDropdownMenu>
    </template>

    <template
      v-if="snapshot?.errors.length"
      #notices
    >
      <UAlert
        v-for="err in snapshot.errors"
        :key="`${err.scope}:${err.message}`"
        color="error"
        variant="subtle"
        icon="i-lucide-file-warning"
        :title="`${err.scope === 'project' ? 'Project' : 'Your'} lsp.json has an error`"
        :description="err.message"
        :actions="[
          {
            label: 'Open file',
            color: 'neutral',
            variant: 'outline',
            onClick: () => void openConfig(err.path)
          }
        ]"
      />
    </template>

    <template #status-cell="{ row }">
      <div class="flex size-5 items-center justify-center">
        <UIcon
          v-if="row.original.id === DRAFT_ID"
          name="i-lucide-file-plus"
          class="size-4 text-muted"
        />
        <StatusDot
          v-else
          :status="DOT[row.original.status]"
          :label="DOT_LABEL[row.original.status]"
        />
      </div>
    </template>

    <template #name-cell="{ row }">
      <div class="min-w-0">
        <div class="flex items-center gap-2 min-w-0">
          <span class="truncate font-mono text-sm">
            {{ row.original.id === DRAFT_ID ? 'New server' : row.original.id }}
          </span>
          <UBadge
            v-if="row.original.id !== DRAFT_ID"
            :label="SOURCE_LABEL[row.original.source]"
            color="neutral"
            variant="outline"
            size="sm"
          />
        </div>
        <p class="text-xs text-muted truncate">
          {{ row.original.languageIds.join(', ') || '—' }}
        </p>
      </div>
    </template>

    <template #control-cell="{ row }">
      <div
        v-if="row.original.id !== DRAFT_ID"
        class="flex items-center justify-end gap-1"
      >
        <USwitch
          v-if="row.original.resolved"
          :model-value="!row.original.disabled"
          size="sm"
          :aria-label="`Run ${row.original.id}`"
          @click.stop
          @update:model-value="setEnabled(row.original.id, $event)"
        />
        <UDropdownMenu
          v-if="rowMenu(row.original).length"
          :items="rowMenu(row.original)"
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

    <template #panel="{ item }">
      <LspEditor
        v-if="item.id === DRAFT_ID || item.editable"
        :key="item.id"
        :spec="item.spec"
        :scope="item.source === 'project' ? 'project' : 'global'"
        :draft="item.id === DRAFT_ID"
        :can-use-project="!!snapshot?.projectConfigPath"
        :tcp="!!item.address"
        @done="closeEditor(item)"
      />
      <dl
        v-else
        class="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-2 px-3 pt-1 text-sm"
      >
        <dt class="text-muted">{{ item.address ? 'Address' : 'Command' }}</dt>
        <dd
          class="font-mono text-xs break-all self-center"
          :class="!item.resolved && 'text-warning'"
        >
          {{
            item.address ?? (item.resolved ? item.command : `${item.command} — not found on PATH`)
          }}
        </dd>
        <template v-if="item.installHint">
          <dt class="text-muted">Install</dt>
          <dd class="flex items-center gap-1 min-w-0">
            <code class="truncate rounded bg-elevated px-1.5 py-0.5 font-mono text-xs">{{
              item.installHint
            }}</code>
            <UButton
              icon="i-lucide-copy"
              size="xs"
              variant="ghost"
              color="neutral"
              :aria-label="`Copy install command for ${item.id}`"
              @click="copyInstall(item)"
            />
          </dd>
        </template>
        <template v-if="item.notes">
          <dt class="text-muted">Notes</dt>
          <dd class="text-xs text-muted self-center">{{ item.notes }}</dd>
        </template>
        <dt class="text-muted">Override</dt>
        <dd class="text-xs text-muted self-center">
          Add a server with the id <span class="font-mono">{{ item.id }}</span> to your lsp.json;
          yours replaces this one.
        </dd>
      </dl>
    </template>
  </InventoryList>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import type {
  LspRegistryEntry,
  LspRegistryEntrySource,
  LspRegistryEntryStatus,
  LspRegistrySnapshot
} from '@shared/lsp'
import type { StatusDotState } from '@renderer/composables/statusDot'
import type { InventoryGroup } from '@renderer/composables/useInventoryList'
import { useSettingsStore } from '@renderer/stores/settings'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import { copyToClipboard } from '@renderer/utils/clipboard'
import { notifyError } from '@renderer/utils/notifyError'
import { swallowTransient } from '@shared/errorStrategy'
import InventoryList from './InventoryList.vue'
import StatusDot from './StatusDot.vue'
import LspEditor from './LspEditor.vue'

const settingsStore = useSettingsStore()
const editorPanel = useEditorPanel()
const toast = useToast()

/** The row "Add server" adds, expanded into the editor until Save or Cancel. */
const DRAFT_ID = '\u0000new-server'

const DOT: Record<LspRegistryEntryStatus, StatusDotState> = {
  running: 'ok',
  starting: 'busy',
  idle: 'idle',
  'not-installed': 'attention',
  disabled: 'off'
}
const DOT_LABEL: Record<LspRegistryEntryStatus, string> = {
  running: 'Running',
  starting: 'Starting',
  idle: 'Idle: no open file uses it',
  'not-installed': 'Not installed',
  disabled: 'Off'
}
const SOURCE_LABEL: Record<LspRegistryEntrySource, string> = {
  builtin: 'Built-in',
  catalog: 'Catalog',
  global: 'Your lsp.json',
  project: 'Project lsp.json'
}

const snapshot = ref<LspRegistrySnapshot | null>(null)
const draft = ref<LspRegistryEntry | null>(null)

const groups = computed<InventoryGroup<LspRegistryEntry>[]>(() => {
  const entries = snapshot.value?.entries ?? []
  return [
    {
      id: 'installed',
      label: 'Installed',
      items: [...(draft.value ? [draft.value] : []), ...entries.filter((e) => e.resolved)],
      empty: {
        icon: 'i-lucide-server-off',
        title: 'No language servers found on this machine',
        description: 'Install one from Not installed, or add your own.'
      }
    },
    {
      id: 'missing',
      label: 'Not installed',
      items: entries.filter((e) => !e.resolved),
      collapsible: true
    }
  ]
})

const columns: TableColumn<LspRegistryEntry>[] = [
  { id: 'status', meta: { class: { td: 'w-10 pr-0' } } },
  { id: 'name' },
  { id: 'control', meta: { class: { td: 'text-right' } } }
]

const listRef = ref<{ open: (id: string) => void; close: () => void } | null>(null)

// ── Loading ─────────────────────────────────────────────────────────────────

/** Re-read the table. Quiet on failure: it re-runs on every registry or status change. */
async function refresh(): Promise<void> {
  snapshot.value = await window.api
    .lspRegistry()
    .catch(swallowTransient(snapshot.value, 'lsp registry'))
}

const refreshing = ref(false)
async function reread(): Promise<void> {
  refreshing.value = true
  try {
    snapshot.value = await window.api.lspRegistry()
  } catch (error) {
    notifyError({ title: "Couldn't read the language server list", error })
  } finally {
    refreshing.value = false
  }
}

// A rebuild (watcher-triggered or after a write) and any session state change
// both move the table — re-read on either rather than reopening settings.
let disposers: Array<() => void> = []
onMounted(() => {
  void refresh()
  disposers = [
    window.api.onLspRegistryChanged(() => void refresh()),
    window.api.onLspServerStatus(() => void refresh())
  ]
})
onUnmounted(() => {
  for (const dispose of disposers) dispose()
  disposers = []
})

// ── Row actions ─────────────────────────────────────────────────────────────

async function setEnabled(id: string, enabled: boolean): Promise<void> {
  const current = settingsStore.get('editor.lsp.disabled')
  const next = enabled ? current.filter((x) => x !== id) : [...new Set([...current, id])]
  try {
    await settingsStore.set('editor.lsp.disabled', next)
  } catch (error) {
    notifyError({ title: `Couldn't turn ${id} ${enabled ? 'on' : 'off'}`, error })
  }
  await refresh()
}

function rowMenu(entry: LspRegistryEntry): DropdownMenuItem[] {
  const items: DropdownMenuItem[] = []
  if (entry.installHint && !entry.resolved) {
    items.push({
      label: 'Copy install command',
      icon: 'i-lucide-copy',
      onSelect: () => void copyInstall(entry)
    })
  }
  if (entry.editable) {
    items.push({
      label: 'Remove',
      icon: 'i-lucide-trash-2',
      color: 'error',
      onSelect: () => void remove(entry)
    })
  }
  return items
}

async function copyInstall(entry: LspRegistryEntry): Promise<void> {
  if (!entry.installHint) return
  if (await copyToClipboard(entry.installHint)) {
    toast.add({ title: 'Install command copied', icon: 'i-lucide-check', color: 'neutral' })
  } else {
    notifyError({
      title: "Couldn't copy the install command",
      description: entry.installHint
    })
  }
}

// IN6: removing your own server is fully restorable, so it goes straight away with Undo.
async function remove(entry: LspRegistryEntry): Promise<void> {
  const scope = entry.source === 'project' ? 'project' : 'global'
  const title = `Couldn't remove ${entry.id}`
  try {
    const result = await window.api.lspRemoveUserServer(scope, entry.id)
    if (!result.ok) {
      notifyError({ title, description: result.errors.join('\n') })
      return
    }
    toast.add({
      title: `Removed ${entry.id}`,
      icon: 'i-lucide-trash-2',
      color: 'neutral',
      actions: [
        {
          label: 'Undo',
          color: 'neutral',
          variant: 'outline',
          onClick: () => void undoRemove(entry.id, scope, result.entry, result.index)
        }
      ]
    })
  } catch (error) {
    notifyError({ title, error })
  }
}

async function undoRemove(
  id: string,
  scope: 'global' | 'project',
  entry: Parameters<typeof window.api.lspAddUserServer>[0],
  index: number
): Promise<void> {
  const title = `Couldn't restore ${id}`
  try {
    const result = await window.api.lspAddUserServer(entry, { scope, index })
    if (!result.ok) notifyError({ title, description: result.errors.join('\n') })
  } catch (error) {
    notifyError({ title, error })
  }
}

// ── Draft + editor ──────────────────────────────────────────────────────────

async function addDraft(): Promise<void> {
  draft.value ??= {
    id: DRAFT_ID,
    source: 'global',
    command: '',
    resolved: true,
    languageIds: [],
    disabled: false,
    status: 'idle',
    editable: true
  }
  await nextTick()
  listRef.value?.open(DRAFT_ID)
}

function closeEditor(item: LspRegistryEntry): void {
  listRef.value?.close()
  if (item.id === DRAFT_ID) draft.value = null
}

async function openConfig(path: string | null | undefined): Promise<void> {
  if (!path) return
  // The file may not exist yet — open a fresh empty array rather than erroring,
  // so the menu item doubles as "create it".
  let content: string
  try {
    content = await window.api.fsReadFile(path)
  } catch {
    // missing file: start it as an empty array (see above)
    content = '[]\n'
  }
  await editorPanel.openFile(path, { content, pin: true })
}

const configMenu = computed<DropdownMenuItem[]>(() => [
  {
    label: 'Open global lsp.json',
    icon: 'i-lucide-file-cog',
    onSelect: () => void openConfig(snapshot.value?.globalConfigPath)
  },
  {
    label: 'Open project lsp.json',
    icon: 'i-lucide-folder-cog',
    disabled: !snapshot.value?.projectConfigPath,
    onSelect: () => void openConfig(snapshot.value?.projectConfigPath)
  }
])
</script>
