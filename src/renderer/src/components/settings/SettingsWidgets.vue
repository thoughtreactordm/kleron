<template>
  <SettingsSection section="widgets">
    <InventoryList
      ref="listRef"
      description="Custom widgets load from ~/.kleron/widgets/."
      :groups="groups"
      :columns="columns"
      :expandable="(r) => !!r.problem || r.kind === 'custom'"
      :search-text="(r) => `${r.name} ${r.author}`"
      refresh-label="Reload custom widgets"
      :refreshing="reloading"
      :empty="{ icon: 'i-tabler-components', title: 'No widgets' }"
      @refresh="reloadWidgets"
    >
      <template #toolbar>
        <UButton
          icon="i-tabler-download"
          label="Install widget"
          variant="soft"
          color="primary"
          size="sm"
          @click="openInstallModal"
        />
        <UButton
          v-if="devMode"
          icon="i-tabler-link"
          label="Link dev widget"
          variant="soft"
          color="primary"
          size="sm"
          @click="openLinkDevModal"
        />
        <UButton
          icon="i-tabler-folder-open"
          label="Open folder"
          variant="ghost"
          color="neutral"
          size="sm"
          @click="widgetStore.openWidgetsFolder()"
        />
      </template>

      <template #icon-cell="{ row }">
        <UIcon
          :name="row.original.icon"
          class="size-5 shrink-0 text-muted"
        />
      </template>

      <template #name-cell="{ row }">
        <div class="min-w-0">
          <div class="flex items-center gap-2 min-w-0">
            <span class="truncate font-medium">{{ row.original.name }}</span>
            <UBadge
              v-if="row.original.devLink"
              :label="row.original.devLink.mode === 'vite' ? 'HMR' : 'DEV'"
              color="info"
              variant="subtle"
              size="sm"
            />
            <UBadge
              v-if="row.original.kind === 'skipped'"
              label="Skipped"
              color="warning"
              variant="subtle"
              size="sm"
            />
            <UBadge
              v-else-if="row.original.approval?.state === 'expanded'"
              label="Needs re-approval"
              color="warning"
              variant="subtle"
              size="sm"
            />
            <UBadge
              v-else-if="row.original.approval?.state === 'changed'"
              label="Changed since trusted"
              color="warning"
              variant="subtle"
              size="sm"
            />
            <UBadge
              v-else-if="row.original.approval"
              :label="row.original.project ? 'Not trusted' : 'Needs approval'"
              color="neutral"
              variant="subtle"
              size="sm"
            />
            <UBadge
              v-else-if="row.original.problem"
              label="Failed to load"
              color="error"
              variant="subtle"
              size="sm"
            />
            <UBadge
              v-if="row.original.mcp"
              :label="mcpBadgeLabel(row.original.mcp.state)"
              :color="mcpBadgeColor(row.original.mcp.state)"
              variant="subtle"
              size="sm"
            />
          </div>
          <p class="text-xs text-muted truncate">{{ row.original.detail }}</p>
        </div>
      </template>

      <template #control-cell="{ row }">
        <div class="flex items-center justify-end gap-1">
          <USwitch
            v-if="row.original.kind !== 'skipped'"
            :model-value="widgetStore.isWidgetEnabled(row.original.id) && !row.original.approval"
            size="sm"
            :aria-label="`${row.original.name} on`"
            @click.stop
            @update:model-value="setEnabled(row.original, $event)"
          />
          <UDropdownMenu
            v-if="row.original.kind === 'custom'"
            :items="menuItems(row.original)"
            :content="{ align: 'end' }"
          >
            <UButton
              icon="i-tabler-dots"
              variant="ghost"
              color="neutral"
              size="sm"
              :aria-label="`${row.original.name} actions`"
            />
          </UDropdownMenu>
        </div>
      </template>

      <template #panel="{ item }">
        <div
          v-if="item.kind === 'custom'"
          class="space-y-3"
        >
          <UAlert
            v-if="reviewAlert(item)"
            :color="item.approval?.state === 'new' ? 'neutral' : 'warning'"
            variant="subtle"
            icon="i-tabler-shield-exclamation"
            :title="reviewAlert(item)?.title"
            :description="reviewAlert(item)?.description"
            :actions="[
              {
                label: 'Review',
                icon: 'i-tabler-shield-check',
                color: 'warning',
                variant: 'outline',
                onClick: () => askConsent(item)
              }
            ]"
          />
          <div
            v-if="item.mcp"
            class="flex flex-wrap items-center gap-2 text-xs text-muted"
          >
            <span class="font-medium text-default">Companion MCP</span>
            <UBadge
              :label="item.mcp.attribution"
              color="primary"
              variant="subtle"
              size="sm"
              class="font-mono"
            />
            <UBadge
              :label="item.mcp.serverName"
              color="neutral"
              variant="outline"
              size="sm"
              class="font-mono"
            />
            <UBadge
              :label="mcpStatusLabel(item.mcp.state)"
              :color="mcpBadgeColor(item.mcp.state)"
              variant="subtle"
              size="sm"
            />
            <span
              v-if="item.mcp.error"
              class="text-error truncate"
            >
              {{ item.mcp.error }}
            </span>
          </div>
          <WidgetPermissionList
            :grants="item.grants ?? []"
            :added="
              item.approval && item.approval.state !== 'new' ? item.approval.diff.added : undefined
            "
            :removed="
              item.approval && item.approval.state !== 'new'
                ? item.approval.diff.removed
                : undefined
            "
            :backend="item.backend"
            :allow-backends="allowBackends"
          />
        </div>
        <UAlert
          v-if="item.problem"
          :class="item.kind === 'custom' && 'mt-3'"
          :color="item.kind === 'skipped' ? 'warning' : 'error'"
          variant="subtle"
          :icon="item.kind === 'skipped' ? 'i-tabler-folder-x' : 'i-tabler-alert-circle'"
          :title="item.kind === 'skipped' ? 'Skipped' : 'Failed to load'"
          :description="item.problem"
          :actions="[
            {
              label: 'Show in folder',
              icon: 'i-tabler-folder-search',
              color: 'neutral',
              variant: 'outline',
              onClick: () => widgetStore.openWidgetsFolder(item.folder)
            },
            ...(item.devLink
              ? [
                  {
                    label: 'Unlink',
                    icon: 'i-tabler-unlink',
                    color: 'neutral' as const,
                    variant: 'outline' as const,
                    onClick: () => void widgetStore.unlinkDevWidget(item.devLink!.id)
                  }
                ]
              : [])
          ]"
        />
      </template>
    </InventoryList>

    <div class="mt-6 space-y-4">
      <UFormField
        v-show="vis('widgets.allowBackends')"
        :label="label('widgets.allowBackends')"
        :description="desc('widgets.allowBackends')"
      >
        <USwitch v-model="allowBackends" />
      </UFormField>

      <UFormField
        v-show="vis('widgets.delegateMaxTier')"
        :label="label('widgets.delegateMaxTier')"
        :description="desc('widgets.delegateMaxTier')"
      >
        <SettingControl
          setting-key="widgets.delegateMaxTier"
          :items="DELEGATE_TIER_ITEMS"
        />
      </UFormField>

      <UFormField
        v-show="vis('widgets.devMode')"
        :label="label('widgets.devMode')"
        :description="desc('widgets.devMode')"
      >
        <USwitch v-model="devMode" />
      </UFormField>
    </div>

    <WidgetConsentModal
      v-if="consent"
      v-model:open="consentOpen"
      :name="consent.name"
      :author="consent.author"
      :grants="consent.grants ?? []"
      :backend="consent.backend"
      :allow-backends="allowBackends"
      :expanded="consent.approval?.state === 'expanded'"
      :changed="consent.approval?.state === 'changed'"
      :trust-from="consent.project?.spaceName"
      :added="consent.approval?.diff.added"
      :removed="consent.approval?.diff.removed"
      :busy="approving"
      @approve="approveConsent"
    />
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import { useWidgetStore, type WidgetInstance } from '@renderer/stores/widgets'
import type { InventoryGroup } from '@renderer/composables/useInventoryList'
import { itemsMatching, useSettingsItemTarget } from '@renderer/composables/useSettingsItems'
import { settingModel, useSettingsFields } from '@renderer/composables/useSettingsFields'
import { notifyError } from '@renderer/utils/notifyError'
import { isAllowedExternalUrl, widgetPermissionList } from '@shared/widgetPolicy'
import {
  widgetHasMcpBackend,
  widgetHasPanelSurface,
  widgetMcpAttribution,
  widgetMcpServerName,
  type WidgetBackendConfig,
  type WidgetDevLink,
  type WidgetInstallSuccess,
  type WidgetMcpStatusState,
  type WidgetProjectInfo
} from '@shared/widgets'
import { useLayoutStore } from '@renderer/stores/layout'
import SettingsSection from './SettingsSection.vue'
import SettingControl from './SettingControl.vue'
import InventoryList from './InventoryList.vue'
import WidgetConsentModal from './WidgetConsentModal.vue'
import WidgetPermissionList from './WidgetPermissionList.vue'
import WidgetDevLinkModal from '@renderer/components/widgets/WidgetDevLinkModal.vue'
import WidgetInstallModal from '@renderer/components/widgets/WidgetInstallModal.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const widgetStore = useWidgetStore()
const { vis, label, desc } = useSettingsFields(props)
const devMode = settingModel('widgets.devMode')
const allowBackends = settingModel('widgets.allowBackends')

const DELEGATE_TIER_ITEMS = [
  { label: 'Local only', value: 'local' },
  { label: 'Cheap', value: 'cheap' },
  { label: 'Standard', value: 'standard' }
]

interface WidgetRow {
  /** The widget id, or `skipped:<folder>` (a skipped folder can share a builtin's id). */
  id: string
  kind: 'builtin' | 'custom' | 'skipped'
  name: string
  author: string
  icon: string
  detail: string
  /** Why it failed to load or was skipped; such rows expand to show it. */
  problem?: string
  /** Folder name under ~/.kleron/widgets/ (custom and skipped). */
  folder?: string
  url?: string
  /** Custom widgets: the permission grants its manifest asks for (W5). */
  grants?: string[]
  /** Custom v3 widgets: companion backend config for the Local Process alert (WS55). */
  backend?: WidgetBackendConfig
  /** Custom v3 widgets with `backend.mcp`: managed MCP server attribution & status (WS55-7). */
  mcp?: {
    serverName: string
    attribution: string
    state: WidgetMcpStatusState
    error?: string
  }
  /** Custom widgets awaiting approval or re-approval. */
  approval?: WidgetInstance['approval']
  /** A project-local widget (W4): the space whose `.kleron/widgets/` it's in. */
  project?: WidgetProjectInfo
  /** A dev-linked widget (WS55-4): watched dist/ or Vite HMR server. */
  devLink?: WidgetDevLink
}

function mcpStatusLabel(state: WidgetMcpStatusState): string {
  switch (state) {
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

function mcpBadgeLabel(state: WidgetMcpStatusState): string {
  return `MCP · ${mcpStatusLabel(state)}`
}

function mcpBadgeColor(
  state: WidgetMcpStatusState
): 'success' | 'info' | 'neutral' | 'error' | 'warning' {
  switch (state) {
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

function widgetRow(w: WidgetInstance): WidgetRow {
  const m = w.manifest
  const custom = w.source === 'external'
  const hasMcp = custom && widgetHasMcpBackend(m.backend)
  const liveMcp = hasMcp ? widgetStore.mcpStatuses[m.id] : undefined
  const mcpState: WidgetMcpStatusState =
    w.approval?.state === 'changed'
      ? 'revoked'
      : !allowBackends.value || !widgetStore.isWidgetEnabled(m.id) || !!w.approval
        ? liveMcp?.state === 'revoked'
          ? 'revoked'
          : 'stopped'
        : (liveMcp?.state ?? 'stopped')
  return {
    id: m.id,
    kind: custom ? 'custom' : 'builtin',
    name: m.name,
    author: m.author,
    icon: m.icon,
    detail: [
      `by ${m.author}`,
      m.type === 'thin' ? 'Status' : 'Interactive',
      ...(w.project ? [`from ${w.project.spaceName}`] : []),
      ...(w.devLink
        ? [
            w.devLink.mode === 'vite'
              ? `HMR: ${w.devLink.devServerUrl}`
              : `Watched: ${w.devLink.dir}`
          ]
        : [])
    ].join(' · '),
    problem: w.status === 'error' ? (w.error ?? 'The widget failed to load.') : undefined,
    folder: custom ? m.id : undefined,
    url: m.url,
    grants: custom ? widgetPermissionList(m.permissions, m.backend) : undefined,
    backend: custom ? m.backend : undefined,
    mcp: hasMcp
      ? {
          serverName: widgetMcpServerName(m.id),
          attribution: widgetMcpAttribution(m.id),
          state: mcpState,
          ...(liveMcp?.error && mcpState === 'crashed' ? { error: liveMcp.error } : {})
        }
      : undefined,
    approval: w.approval,
    project: w.project,
    devLink: w.devLink
  }
}

onMounted(() => {
  for (const w of widgetStore.allWidgets) {
    if (w.source === 'external' && widgetHasMcpBackend(w.manifest.backend)) {
      void widgetStore.refreshMcpStatus(w.manifest.id)
    }
  }
})

/** The alert over a custom widget's permissions that leads to its consent step. */
function reviewAlert(row: WidgetRow): { title: string; description: string } | null {
  switch (row.approval?.state) {
    case 'expanded':
      return {
        title: 'Needs re-approval',
        description:
          'It now asks for more than you approved, so it stays off until you review the change.'
      }
    case 'changed':
      return {
        title: 'Changed since you trusted it',
        description: 'Its files changed, so it stays off until you review it again.'
      }
    case 'new':
      return row.project
        ? {
            title: 'Not trusted',
            description: `${row.project.spaceName} ships this widget. It won't run until you trust it.`
          }
        : null
    default:
      return null
  }
}

// Search (WS45-6): a match on 'widgets.enabled' or the tab lists every widget; otherwise
// only the widgets whose name matched (SettingsContent feeds their names to search).
const matched = computed(() =>
  props.filter?.has('widgets.enabled') ? null : itemsMatching(props.filter, 'widgets')
)
const shown = (r: WidgetRow): boolean => !matched.value || matched.value.has(r.id)

const groups = computed<InventoryGroup<WidgetRow>[]>(() => {
  const rows = widgetStore.allWidgets.map(widgetRow).filter(shown)
  const skipped = widgetStore.skipped
    .map((s): WidgetRow => ({
      id: `skipped:${s.id}`,
      kind: 'skipped',
      name: s.name,
      author: '',
      icon: 'i-tabler-puzzle',
      detail: s.devLink
        ? s.devLink.mode === 'vite'
          ? `HMR: ${s.devLink.devServerUrl}`
          : `Watched: ${s.devLink.dir}`
        : s.project
          ? `${s.project.spaceName} · .kleron/widgets/${s.project.folder}`
          : `~/.kleron/widgets/${s.id}`,
      problem: s.reason,
      folder: s.id,
      devLink: s.devLink
    }))
    .filter(shown)
  const all: InventoryGroup<WidgetRow>[] = [
    { id: 'builtin', label: 'Built-in', items: rows.filter((r) => r.kind === 'builtin') },
    // Project-local widgets (W4): only while a live space ships some.
    ...(rows.some((r) => r.project)
      ? [{ id: 'project', label: 'From projects', items: rows.filter((r) => r.project) }]
      : []),
    {
      id: 'custom',
      label: 'Custom',
      items: rows.filter((r) => r.kind === 'custom' && !r.project),
      empty: {
        icon: 'i-tabler-puzzle',
        title: 'No custom widgets',
        description:
          'Drop a widget folder into ~/.kleron/widgets/, or ask an agent to build one with the build-kleron-thin-widget or build-kleron-rich-widget skill.',
        actions: [
          {
            label: 'Install widget',
            icon: 'i-tabler-download',
            color: 'primary',
            variant: 'soft',
            onClick: () => void openInstallModal()
          },
          {
            label: 'Open folder',
            icon: 'i-tabler-folder-open',
            color: 'neutral',
            variant: 'outline',
            onClick: () => void widgetStore.openWidgetsFolder()
          }
        ]
      }
    },
    // A search hit on a skipped folder opens the group.
    { id: 'skipped', label: 'Skipped', items: skipped, collapsible: true, open: !!matched.value }
  ]
  // While searching, groups without a hit drop out instead of showing their empty state.
  return matched.value ? all.filter((g) => g.items.length) : all
})

const columns: TableColumn<WidgetRow>[] = [
  { id: 'icon', meta: { class: { td: 'w-10 pr-0' } } },
  { id: 'name' },
  { id: 'control', meta: { class: { td: 'text-right' } } }
]

const listRef = ref<{ open: (id: string) => void } | null>(null)
useSettingsItemTarget('widgets', {
  filter: () => props.filter,
  open: (id) => listRef.value?.open(id)
})

function menuItems(row: WidgetRow): DropdownMenuItem[] {
  return [
    ...(row.backend && !row.approval && widgetStore.isWidgetEnabled(row.id) && allowBackends.value
      ? [
          {
            label: 'Restart backend',
            icon: 'i-tabler-rotate-clockwise',
            onSelect: () => void widgetStore.restartWidgetBackend(row.id)
          }
        ]
      : []),
    ...(row.devLink
      ? [
          {
            label: 'Unlink dev widget',
            icon: 'i-tabler-unlink',
            onSelect: () => void widgetStore.unlinkDevWidget(row.devLink!.id)
          }
        ]
      : []),
    ...(row.url
      ? [
          {
            label: 'View source',
            icon: 'i-tabler-external-link',
            onSelect: () => openSource(row)
          }
        ]
      : []),
    {
      label: 'Show in folder',
      icon: 'i-tabler-folder-search',
      onSelect: () => void widgetStore.openWidgetsFolder(row.folder)
    }
  ]
}

const overlay = useOverlay()
const layoutStore = useLayoutStore()

async function openInstallModal(): Promise<void> {
  const installed = (await overlay.create(WidgetInstallModal, { destroyOnClose: true }).open()) as
    WidgetInstallSuccess | null | undefined
  if (!installed) return
  const inst = widgetStore.widgets[installed.id]
  if (inst) {
    askConsent(widgetRow(inst))
  }
}

async function openLinkDevModal(): Promise<void> {
  const link = (await overlay.create(WidgetDevLinkModal, { destroyOnClose: true }).open()) as
    WidgetDevLink | null | undefined
  if (!link) return
  const inst = widgetStore.widgets[link.id]
  if (inst && widgetHasPanelSurface(inst.manifest)) {
    layoutStore.openWidgetPanel(link.id)
  }
}

// Turning a custom widget on is a consent step (W5): its permissions show in a
// modal first. Builtins are trusted in-process code and toggle directly.
const consent = ref<WidgetRow | null>(null)
const consentOpen = ref(false)
const approving = ref(false)

function setEnabled(row: WidgetRow, enabled: boolean): void {
  if (enabled && row.kind === 'custom') askConsent(row)
  else widgetStore.toggleWidget(row.id, enabled)
}

function askConsent(row: WidgetRow): void {
  consent.value = row
  consentOpen.value = true
}

async function approveConsent(): Promise<void> {
  const row = consent.value
  if (!row) return
  approving.value = true
  try {
    if (await widgetStore.approveWidget(row.id, row.grants ?? [])) consentOpen.value = false
  } finally {
    approving.value = false
  }
}

const reloading = ref(false)

async function reloadWidgets(): Promise<void> {
  reloading.value = true
  try {
    await widgetStore.reloadExternalWidgets()
  } finally {
    reloading.value = false
  }
}

function openSource(row: WidgetRow): void {
  const url = row.url ?? ''
  const title = 'Could not open the widget source link'
  if (!isAllowedExternalUrl(url)) {
    notifyError({
      title,
      description: `"${url}" is not an http(s) link. Fix "url" in the widget's manifest.json.`
    })
    return
  }
  window.api.widgetsOpenExternal(url).catch((error) => notifyError({ title, error }))
}
</script>
