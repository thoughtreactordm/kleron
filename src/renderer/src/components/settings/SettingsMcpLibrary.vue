<template>
  <!-- Read-only (spec-settings-inventories § MCP servers): no switch, no ⋯. -->
  <InventoryList
    ref="listRef"
    description="Read from Claude Code, Codex config, and active Kleron widget companions."
    :groups="groups"
    :columns="columns"
    :expandable="() => true"
    :search-text="(e) => `${e.name} ${e.attribution ?? ''} ${clientLabel(e.client)} ${e.transport}`"
    refresh-label="Re-read config"
    :refreshing="loading"
    :loading="loading"
    :error="error ? { title: 'Could not read MCP server config', description: error } : null"
    :empty="{
      icon: 'i-tabler-library',
      title: 'No MCP servers configured',
      description: 'Add one with the Claude Code or Codex CLI and it shows up here.',
      actions: [
        {
          label: 'Copy claude mcp add',
          icon: 'i-tabler-copy',
          color: 'neutral',
          variant: 'outline',
          onClick: () => void copyAddCommand()
        }
      ]
    }"
    @refresh="load"
  >
    <template
      v-if="warnings.length"
      #notices
    >
      <UAlert
        v-for="warning in warnings"
        :key="warning"
        color="warning"
        variant="subtle"
        icon="i-tabler-alert-triangle"
        title="A client config couldn't be read"
        :description="warning"
      />
    </template>

    <template #lead-cell="{ row }">
      <UIcon
        :name="row.original.transport === 'stdio' ? 'i-tabler-terminal-2' : 'i-tabler-world'"
        class="size-4 shrink-0 text-muted"
      />
    </template>

    <template #name-cell="{ row }">
      <div class="flex items-center gap-2 min-w-0">
        <span
          class="truncate font-medium"
          :class="row.original.enabled === false && 'text-muted'"
          >{{ row.original.name }}</span
        >
        <UBadge
          :label="clientLabel(row.original.client)"
          variant="outline"
          color="neutral"
          size="sm"
        />
        <UBadge
          v-if="row.original.attribution"
          :label="row.original.attribution"
          variant="subtle"
          color="primary"
          size="sm"
          class="font-mono"
        />
        <UBadge
          v-if="row.original.status"
          :label="managedStatusLabel(row.original.status)"
          :color="managedStatusColor(row.original.status)"
          variant="subtle"
          size="sm"
        />
        <UBadge
          v-if="row.original.enabled === false"
          label="Disabled"
          variant="subtle"
          color="neutral"
          size="sm"
        />
      </div>
    </template>

    <template #summary-cell="{ row }">
      <span class="text-xs text-muted font-mono">{{ transportLabel(row.original.transport) }}</span>
    </template>

    <template #panel="{ item }">
      <dl class="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-2 text-sm px-4 py-2">
        <template v-if="item.attribution">
          <dt class="text-muted">Owner</dt>
          <dd class="flex items-center gap-2 min-w-0">
            <span
              v-if="item.widgetName"
              class="text-xs font-medium"
              >{{ item.widgetName }}</span
            >
            <UBadge
              :label="item.attribution"
              variant="subtle"
              color="primary"
              size="sm"
              class="font-mono"
            />
          </dd>
        </template>
        <template v-if="item.status">
          <dt class="text-muted">Status</dt>
          <dd class="flex items-center gap-2 min-w-0">
            <UBadge
              :label="managedStatusLabel(item.status)"
              :color="managedStatusColor(item.status)"
              variant="subtle"
              size="sm"
            />
            <span
              v-if="item.statusError"
              class="text-xs text-error break-all"
              >{{ item.statusError }}</span
            >
          </dd>
        </template>
        <dt class="text-muted">{{ item.url ? 'URL' : 'Command' }}</dt>
        <dd class="flex items-start gap-1 min-w-0">
          <span class="flex-1 font-mono text-xs break-all">{{
            connection(item) || 'Not set in the config'
          }}</span>
          <UButton
            v-if="connection(item)"
            :icon="copiedId === item.id ? 'i-tabler-check' : 'i-tabler-copy'"
            variant="ghost"
            color="neutral"
            size="xs"
            :aria-label="item.url ? 'Copy URL' : 'Copy command'"
            @click="copy(connection(item), item.id)"
          />
        </dd>
        <dt class="text-muted">Environment</dt>
        <dd class="flex flex-wrap gap-1">
          <UBadge
            v-for="name in item.environmentNames"
            :key="name"
            :label="name"
            variant="soft"
            color="neutral"
            size="sm"
            class="font-mono"
          />
          <span
            v-if="!item.environmentNames.length"
            class="text-xs text-dimmed"
            >None</span
          >
        </dd>
        <dt class="text-muted">Defined in</dt>
        <dd class="font-mono text-xs text-muted break-all">{{ item.source }}</dd>
      </dl>
    </template>
  </InventoryList>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { TableColumn } from '@nuxt/ui'
import type { McpLibraryClient, McpLibraryEntry, McpManagedStatus } from '@shared/mcpRegistry'
import type { InventoryGroup } from '@renderer/composables/useInventoryList'
import { useMcpLibrary } from '@renderer/composables/useMcpLibrary'
import { itemsMatching, useSettingsItemTarget } from '@renderer/composables/useSettingsItems'
import { copyToClipboard } from '@renderer/utils/clipboard'
import { notifyError } from '@renderer/utils/notifyError'
import InventoryList from './InventoryList.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { entries, warnings, loading, error, load } = useMcpLibrary()
const cleanups: Array<() => void> = []
onMounted(() => {
  void load()
  const offMcpStatus = window.api.onWidgetsMcpStatus?.(() => void load())
  const offWidgetsChanged = window.api.onWidgetsChanged?.(() => void load())
  if (offMcpStatus) cleanups.push(offMcpStatus)
  if (offWidgetsChanged) cleanups.push(offWidgetsChanged)
})
onUnmounted(() => {
  for (const off of cleanups.splice(0)) off()
})

// Search: a match on the list itself shows every server; otherwise only the servers whose
// name matched (SettingsContent feeds their names to search).
const matched = computed(() =>
  props.filter?.has('mcp.library') ? null : itemsMatching(props.filter, 'bridge')
)

const groups = computed<InventoryGroup<McpLibraryEntry>[]>(() => {
  const shown = entries.value.filter((e) => !matched.value || matched.value.has(e.id))
  return [
    // Claude's per-project entry in ~/.claude.json ('local') applies to this project too.
    { id: 'project', label: 'This project', items: shown.filter((e) => e.scope !== 'user') },
    { id: 'user', label: 'Your account', items: shown.filter((e) => e.scope === 'user') }
  ].filter((g) => g.items.length)
})

const columns: TableColumn<McpLibraryEntry>[] = [
  { id: 'lead', meta: { class: { td: 'w-8 pr-0' } } },
  { id: 'name' },
  { id: 'summary', meta: { class: { td: 'w-20 text-right' } } }
]

const listRef = ref<{ open: (id: string) => void } | null>(null)
useSettingsItemTarget('bridge', {
  filter: () => props.filter,
  open: (id) => listRef.value?.open(id)
})

function clientLabel(client: McpLibraryClient): string {
  if (client === 'widget') return 'Widget'
  return client === 'claude' ? 'Claude Code' : 'Codex'
}

function managedStatusLabel(status: McpManagedStatus): string {
  switch (status) {
    case 'running':
      return 'Running'
    case 'starting':
      return 'Starting'
    case 'crashed':
      return 'Crashed'
    case 'revoked':
      return 'Revoked'
    default:
      return 'Stopped'
  }
}

function managedStatusColor(
  status: McpManagedStatus
): 'success' | 'info' | 'neutral' | 'error' | 'warning' {
  switch (status) {
    case 'running':
      return 'success'
    case 'starting':
      return 'info'
    case 'crashed':
      return 'error'
    case 'revoked':
      return 'warning'
    default:
      return 'neutral'
  }
}

function transportLabel(transport: string): string {
  return transport === 'streamable_http' || transport === 'streamable-http' ? 'http' : transport
}

function connection(entry: McpLibraryEntry): string {
  return entry.url ?? [entry.command, ...(entry.args ?? [])].filter(Boolean).join(' ')
}

const toast = useToast()
const copiedId = ref<string | null>(null)

async function copyAddCommand(): Promise<void> {
  if (await copy('claude mcp add')) {
    toast.add({ title: 'Copied claude mcp add', color: 'success', icon: 'i-tabler-check' })
  }
}

async function copy(text: string, id?: string): Promise<boolean> {
  if (!(await copyToClipboard(text))) {
    notifyError({
      title: 'Could not copy to the clipboard',
      description: `Select and copy it by hand: ${text}`
    })
    return false
  }
  if (id) {
    copiedId.value = id
    window.setTimeout(() => {
      if (copiedId.value === id) copiedId.value = null
    }, 1500)
  }
  return true
}
</script>
