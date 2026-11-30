<template>
  <SettingsSection section="widgets">
    <InventoryList
      ref="listRef"
      title="Widgets"
      description="Custom widgets load from ~/.kleron/widgets/."
      :groups="groups"
      :columns="columns"
      :expandable="(r) => !!r.problem"
      :search-text="(r) => `${r.name} ${r.author}`"
      refresh-label="Reload custom widgets"
      :refreshing="reloading"
      :empty="{ icon: 'i-lucide-blocks', title: 'No widgets' }"
      @refresh="reloadWidgets"
    >
      <template #toolbar>
        <UButton
          icon="i-lucide-folder-open"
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
              v-if="row.original.kind === 'skipped'"
              label="Skipped"
              color="warning"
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
          </div>
          <p class="text-xs text-muted truncate">{{ row.original.detail }}</p>
        </div>
      </template>

      <template #control-cell="{ row }">
        <div class="flex items-center justify-end gap-1">
          <USwitch
            v-if="row.original.kind !== 'skipped'"
            :model-value="widgetStore.isWidgetEnabled(row.original.id)"
            size="sm"
            :aria-label="`${row.original.name} on`"
            @click.stop
            @update:model-value="widgetStore.toggleWidget(row.original.id, $event)"
          />
          <UDropdownMenu
            v-if="row.original.kind === 'custom'"
            :items="menuItems(row.original)"
            :content="{ align: 'end' }"
          >
            <UButton
              icon="i-lucide-ellipsis"
              variant="ghost"
              color="neutral"
              size="sm"
              :aria-label="`${row.original.name} actions`"
            />
          </UDropdownMenu>
        </div>
      </template>

      <template #panel="{ item }">
        <UAlert
          :color="item.kind === 'skipped' ? 'warning' : 'error'"
          variant="subtle"
          :icon="item.kind === 'skipped' ? 'i-lucide-folder-x' : 'i-lucide-circle-alert'"
          :title="item.kind === 'skipped' ? 'Skipped' : 'Failed to load'"
          :description="item.problem"
          :actions="[
            {
              label: 'Show in folder',
              icon: 'i-lucide-folder-search',
              color: 'neutral',
              variant: 'outline',
              onClick: () => widgetStore.openWidgetsFolder(item.folder)
            }
          ]"
        />
      </template>
    </InventoryList>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import { useWidgetStore, type WidgetInstance } from '@renderer/stores/widgets'
import type { InventoryGroup } from '@renderer/composables/useInventoryList'
import { itemsMatching, useSettingsItemTarget } from '@renderer/composables/useSettingsItems'
import { notifyError } from '@renderer/utils/notifyError'
import { isAllowedExternalUrl } from '@shared/widgetPolicy'
import SettingsSection from './SettingsSection.vue'
import InventoryList from './InventoryList.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const widgetStore = useWidgetStore()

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
}

function widgetRow(w: WidgetInstance): WidgetRow {
  const m = w.manifest
  const custom = w.source === 'external'
  return {
    id: m.id,
    kind: custom ? 'custom' : 'builtin',
    name: m.name,
    author: m.author,
    icon: m.icon,
    detail: `by ${m.author} · ${m.type === 'thin' ? 'Status' : 'Interactive'}`,
    problem: w.status === 'error' ? (w.error ?? 'The widget failed to load.') : undefined,
    folder: custom ? m.id : undefined,
    url: m.url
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
    .map(
      (s): WidgetRow => ({
        id: `skipped:${s.id}`,
        kind: 'skipped',
        name: s.name,
        author: '',
        icon: 'i-lucide-puzzle',
        detail: `~/.kleron/widgets/${s.id}`,
        problem: s.reason,
        folder: s.id
      })
    )
    .filter(shown)
  const all: InventoryGroup<WidgetRow>[] = [
    { id: 'builtin', label: 'Built-in', items: rows.filter((r) => r.kind === 'builtin') },
    {
      id: 'custom',
      label: 'Custom',
      items: rows.filter((r) => r.kind === 'custom'),
      empty: {
        icon: 'i-lucide-puzzle',
        title: 'No custom widgets',
        description:
          'Drop a widget folder into ~/.kleron/widgets/, or ask an agent to build one with the build-kleron-thin-widget or build-kleron-rich-widget skill.',
        actions: [
          {
            label: 'Open folder',
            icon: 'i-lucide-folder-open',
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
    ...(row.url
      ? [{ label: 'View source', icon: 'i-lucide-external-link', onSelect: () => openSource(row) }]
      : []),
    {
      label: 'Show in folder',
      icon: 'i-lucide-folder-search',
      onSelect: () => void widgetStore.openWidgetsFolder(row.folder)
    }
  ]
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
