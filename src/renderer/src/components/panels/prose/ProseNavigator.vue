<template>
  <USidebar
    collapsible="none"
    class="flex-1 min-h-0"
    :ui="{
      root: 'w-full border-0',
      inner: 'divide-y-0',
      header: 'min-h-0 px-2 py-1 gap-1',
      body: 'p-0 py-1 gap-1'
    }"
  >
    <template #header>
      <span
        class="flex-1 min-w-0 truncate type-micro font-semibold uppercase tracking-wide text-muted"
      >
        Navigator
      </span>
      <UTooltip text="Pin a folder">
        <UButton
          icon="i-lucide-folder-plus"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Pin a folder"
          @click="pickAndPin"
        />
      </UTooltip>
    </template>

    <ProseNavSection
      v-if="recentItems.length > 0"
      v-model:open="sectionOpen.recent"
      title="Recent"
      icon="i-lucide-history"
    >
      <ProseNavTree
        :items="recentItems"
        :active-key="activeKey"
        :context-items="fileMenu"
        @open="open"
      />
    </ProseNavSection>

    <ProseNavSection
      v-if="favoriteItems.length > 0"
      v-model:open="sectionOpen.favorites"
      title="Favorites"
      icon="i-lucide-star"
    >
      <ProseNavTree
        :items="favoriteItems"
        :active-key="activeKey"
        :context-items="fileMenu"
        @open="open"
      />
    </ProseNavSection>

    <ProseNavSection
      v-for="view in pinViews"
      :key="view.pin.id"
      :open="sectionOpen[view.pin.id] ?? true"
      icon="i-lucide-pin"
      :tooltip="view.tooltip"
      @update:open="(v: boolean) => (sectionOpen[view.pin.id] = v)"
    >
      <template #title>
        <UInput
          v-if="renamingPinId === view.pin.id"
          v-model="renameDraft"
          size="xs"
          autofocus
          @click.stop
          @keydown.stop
          @keydown.enter="commitRename(view)"
          @keydown.escape="renamingPinId = null"
          @blur="commitRename(view)"
        />
        <UContextMenu
          v-else
          :items="pinMenu(view)"
        >
          <span class="text-sm font-medium text-default">{{ view.label }}</span>
        </UContextMenu>
      </template>
      <template #actions>
        <UDropdownMenu :items="pinMenu(view)">
          <UButton
            icon="i-lucide-ellipsis"
            size="xs"
            color="neutral"
            variant="ghost"
            aria-label="Pin options"
          />
        </UDropdownMenu>
      </template>
      <ProseNavTree
        :items="view.items"
        :active-key="activeKey"
        :expanded="expandedByPin[view.pin.id] ?? []"
        :context-items="treeMenu"
        @update:expanded="(keys: string[]) => setExpanded(view.pin.id, keys)"
        @open="open"
      />
    </ProseNavSection>

    <UEmpty
      v-if="proseStore.configLoaded && pinViews.length === 0"
      icon="i-lucide-folder-tree"
      :title="proseStore.configError ? 'Pins unavailable' : 'No pinned folders'"
      :description="
        proseStore.configError
          ? 'Fix or delete .kleron/prose.json to see your pins.'
          : 'Pin a folder of docs to browse it here.'
      "
      variant="naked"
      size="sm"
      :actions="
        proseStore.configError
          ? []
          : [
              {
                label: 'Pin a folder',
                icon: 'i-lucide-folder-plus',
                size: 'xs',
                color: 'neutral',
                variant: 'subtle',
                onClick: pickAndPin
              }
            ]
      "
    />

    <ProseNavSection
      v-if="looseItems.length > 0"
      v-model:open="sectionOpen.loose"
      title="Loose"
      icon="i-lucide-files"
      :count="looseItems.length"
      tooltip="Open tabs outside any pinned folder"
    >
      <ProseNavTree
        :items="looseItems"
        :active-key="activeKey"
        :context-items="fileMenu"
        @open="open"
      />
    </ProseNavSection>
  </USidebar>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch, watchEffect } from 'vue'
import type { ContextMenuItem } from '@nuxt/ui'
import { joinProseRelPath, sortByProseOrder, type ProsePin, type ProseRef } from '@shared/prose'
import { useProseStore } from '@renderer/stores/prose'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useProseFiles } from '@renderer/composables/useProseFiles'
import { useProsePins } from '@renderer/composables/useProsePins'
import { useProseDirs } from '@renderer/composables/useProseDirs'
import { notifyError } from '@renderer/utils/notifyError'
import ProseNavSection from './ProseNavSection.vue'
import ProseNavTree, { type ProseNavItem } from './ProseNavTree.vue'

const proseStore = useProseStore()
const workspaceStore = useWorkspaceStore()
const { openDoc } = useProseFiles()
const { refFor, absPathOf, pinPath, pickAndPin } = useProsePins()
const dirs = useProseDirs()

function toPosix(p: string): string {
  return p.replace(/\\/g, '/')
}

function basename(p: string): string {
  return p.slice(p.lastIndexOf('/') + 1)
}

// ── Section open state (local, survives restarts) ───────────────────────────

const SECTIONS_KEY = 'prose:navigator-sections'

function loadSections(): Record<string, boolean> {
  try {
    const raw = JSON.parse(localStorage.getItem(SECTIONS_KEY) ?? '{}')
    return raw && typeof raw === 'object' ? raw : {}
  } catch {
    return {}
  }
}

const sectionOpen = reactive<Record<string, boolean>>({
  recent: true,
  favorites: true,
  loose: true,
  ...loadSections()
})
watch(sectionOpen, (v) => localStorage.setItem(SECTIONS_KEY, JSON.stringify(v)), { deep: true })

// ── Active doc ──────────────────────────────────────────────────────────────

const activeKey = computed(() => {
  const tab = proseStore.activeTab
  if (!tab) return null
  return tab.filepath ? toPosix(tab.filepath) : `tab:${tab.id}`
})

// ── Recent / Favorites ──────────────────────────────────────────────────────

function fileItem(ref: ProseRef): ProseNavItem | null {
  const path = absPathOf(ref)
  if (!path) return null
  return {
    key: path,
    label: basename(path),
    kind: 'file',
    path,
    ref,
    icon: 'i-lucide-file-text',
    tooltip: ref.relPath
  }
}

const recentItems = computed(() =>
  proseStore.recent.map(fileItem).filter((i): i is ProseNavItem => i !== null)
)
const favoriteItems = computed(() =>
  proseStore.favorites.map(fileItem).filter((i): i is ProseNavItem => i !== null)
)

// ── Pinned folders ──────────────────────────────────────────────────────────

interface PinView {
  pin: ProsePin
  path: string | null
  label: string
  tooltip: string
  items: ProseNavItem[]
}

function placeholder(key: string, label: string): ProseNavItem {
  return { key: `${key}#${label}`, label, kind: 'placeholder', disabled: true }
}

function buildChildren(rootId: string, relDir: string, absDir: string): ProseNavItem[] {
  const listing = dirs.listing(absDir)
  if (!listing) return [placeholder(absDir, 'Loading…')]
  if (listing.state === 'missing') return [placeholder(absDir, 'Folder not found')]
  const entries = sortByProseOrder(
    listing.entries,
    (e) => e.name,
    proseStore.orderFor({ rootId, relPath: relDir })
  )
  return entries.map((e) => {
    const ref = { rootId, relPath: joinProseRelPath(relDir, e.name) }
    if (e.type === 'file') {
      return {
        key: e.path,
        label: e.name,
        kind: 'file',
        path: e.path,
        ref,
        icon: 'i-lucide-file-text',
        trailingIcon: proseStore.isFavorite(ref) ? 'i-lucide-star' : undefined
      }
    }
    const children = buildChildren(rootId, ref.relPath, e.path)
    // An empty folder has no chevron, so give it a folder icon of its own.
    return children.length > 0
      ? { key: e.path, label: e.name, kind: 'dir', path: e.path, ref, children }
      : { key: e.path, label: e.name, kind: 'dir', path: e.path, ref, icon: 'i-lucide-folder' }
  })
}

const pinViews = computed<PinView[]>(() =>
  proseStore.pins.map((pin) => {
    const folder = workspaceStore.folders.find((f) => f.id === pin.rootId)
    const path = absPathOf(pin)
    const label = pin.label ?? (pin.relPath ? basename(pin.relPath) : (folder?.name ?? 'Folder'))
    const tooltip = [folder?.name, pin.relPath].filter(Boolean).join('/')
    let items: ProseNavItem[]
    if (!path || folder?.available === false) items = [placeholder(pin.id, 'Folder unavailable')]
    else items = buildChildren(pin.rootId, pin.relPath, path)
    if (items.length === 0) items = [placeholder(pin.id, 'No markdown files')]
    return { pin, path, label, tooltip, items }
  })
)

// Fetch the listing of every open pin and every expanded folder.
const expandedByPin = reactive<Record<string, string[]>>({})

watchEffect(() => {
  for (const view of pinViews.value) {
    if (!view.path || sectionOpen[view.pin.id] === false) continue
    dirs.ensure(view.path)
    for (const key of expandedByPin[view.pin.id] ?? []) dirs.ensure(key)
  }
})

function setExpanded(pinId: string, keys: string[]): void {
  expandedByPin[pinId] = keys
}

// Reveal the active doc: expand its folders inside whichever pin holds it.
// Runs on tab switches and pin changes only, so collapsing a section sticks.
watch(
  () => [activeKey.value, proseStore.pins.map((p) => p.id).join()] as const,
  ([key]) => {
    if (!key || key.startsWith('tab:')) return
    for (const view of pinViews.value) {
      if (!view.path || !key.startsWith(`${view.path}/`)) continue
      const expanded = new Set(expandedByPin[view.pin.id] ?? [])
      const before = expanded.size
      let dir = key.slice(0, key.lastIndexOf('/'))
      while (dir.length > view.path.length) {
        expanded.add(dir)
        dir = dir.slice(0, dir.lastIndexOf('/'))
      }
      if (expanded.size !== before) expandedByPin[view.pin.id] = [...expanded]
      sectionOpen[view.pin.id] = true
    }
  },
  { immediate: true }
)

// ── Loose tabs: open docs outside every pin ─────────────────────────────────

const looseItems = computed<ProseNavItem[]>(() => {
  const pinPaths = pinViews.value.map((v) => v.path).filter((p): p is string => !!p)
  return proseStore.tabs
    .filter((tab) => {
      if (!tab.filepath) return true
      const path = toPosix(tab.filepath)
      return !pinPaths.some((p) => path.startsWith(`${p}/`))
    })
    .map((tab) => ({
      key: tab.filepath ? toPosix(tab.filepath) : `tab:${tab.id}`,
      label: tab.filename || tab.title || 'Untitled',
      kind: 'tab',
      tabId: tab.id,
      path: tab.filepath ? toPosix(tab.filepath) : undefined,
      icon: tab.filepath ? 'i-lucide-file-text' : 'i-lucide-file-plus',
      tooltip: tab.filepath || undefined
    }))
})

// ── Actions ─────────────────────────────────────────────────────────────────

async function open(item: ProseNavItem): Promise<void> {
  if (item.kind === 'tab' && item.tabId) {
    proseStore.setActive(item.tabId)
    return
  }
  if (!item.path) return
  try {
    await openDoc(item.path)
  } catch (err) {
    notifyError({
      title: `Couldn't open ${item.label}`,
      description: `${err instanceof Error ? err.message : 'Unknown error'}. It may have been moved or deleted.`
    })
  }
}

function favoriteEntry(ref: ProseRef): ContextMenuItem {
  const starred = proseStore.isFavorite(ref)
  return {
    label: starred ? 'Remove from Favorites' : 'Add to Favorites',
    icon: starred ? 'i-lucide-star-off' : 'i-lucide-star',
    onSelect: () => void proseStore.setFavorite(ref, !starred)
  }
}

function fileMenu(item: ProseNavItem): ContextMenuItem[][] {
  const ref = item.ref ?? (item.path ? refFor(item.path) : null)
  return [
    [{ label: 'Open', icon: 'i-lucide-file-text', onSelect: () => void open(item) }],
    ...(ref ? [[favoriteEntry(ref)]] : [])
  ]
}

function treeMenu(item: ProseNavItem): ContextMenuItem[][] {
  if (item.kind === 'file') return fileMenu(item)
  if (item.kind === 'dir' && item.path) {
    const path = item.path
    return [[{ label: 'Pin Folder', icon: 'i-lucide-pin', onSelect: () => void pinPath(path) }]]
  }
  return []
}

const renamingPinId = ref<string | null>(null)
const renameDraft = ref('')

function pinMenu(view: PinView): ContextMenuItem[][] {
  return [
    [
      {
        label: 'Rename…',
        icon: 'i-lucide-pencil',
        onSelect: () => {
          renameDraft.value = view.label
          renamingPinId.value = view.pin.id
        }
      }
    ],
    [
      {
        label: 'Unpin',
        icon: 'i-lucide-pin-off',
        onSelect: () => void proseStore.unpin(view.pin.id)
      }
    ]
  ]
}

function commitRename(view: PinView): void {
  if (renamingPinId.value !== view.pin.id) return
  renamingPinId.value = null
  const draft = renameDraft.value.trim()
  if (draft === view.label) return
  // Clearing the name falls back to the folder's own name.
  void proseStore.setPinLabel(view.pin.id, draft || null)
}
</script>
