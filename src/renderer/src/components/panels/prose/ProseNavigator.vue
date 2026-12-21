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
      <UTooltip text="New doc">
        <UButton
          icon="i-tabler-file-plus"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="New doc"
          @click="newDoc"
        />
      </UTooltip>
      <UTooltip text="New folder">
        <UButton
          icon="i-tabler-folder-plus"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="New folder"
          @click="startCreate('new-folder')"
        />
      </UTooltip>
      <UTooltip text="Pin a folder">
        <UButton
          icon="i-tabler-pin"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Pin a folder"
          @click="pickAndPin"
        />
      </UTooltip>
    </template>

    <ProseSearch
      v-model:query="searchQuery"
      :pin-labels="pinLabels"
    />

    <!-- Search results replace the sections while there's a query -->
    <template v-if="!searchQuery.trim()">
      <ProseNavSection
        v-if="recentItems.length > 0"
        v-model:open="sectionOpen.recent"
        title="Recent"
        icon="i-tabler-history"
      >
        <FileNavTree
          :items="recentItems"
          :active-key="activeKey"
          :chat-drag="rowChatDrag"
          :context-items="fileMenu"
          @open="open"
        />
      </ProseNavSection>

      <ProseNavSection
        v-if="favoriteItems.length > 0"
        v-model:open="sectionOpen.favorites"
        title="Favorites"
        icon="i-tabler-star"
      >
        <FileNavTree
          :items="favoriteItems"
          :active-key="activeKey"
          :chat-drag="rowChatDrag"
          :context-items="fileMenu"
          @open="open"
        />
      </ProseNavSection>

      <ProseNavSection
        v-for="view in pinViews"
        :key="view.pin.id"
        :open="sectionOpen[view.pin.id] ?? true"
        icon="i-tabler-pin"
        :tooltip="view.tooltip"
        @update:open="(v: boolean) => (sectionOpen[view.pin.id] = v)"
      >
        <template #title>
          <UInput
            v-if="renamingPinId === view.pin.id"
            v-model="renameDraft"
            aria-label="Pin name"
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
            :content="{ onCloseAutoFocus: keepEditFocus }"
          >
            <span
              class="type-item-title text-default"
              :draggable="!!pinTarget(view)"
              @pointerdown="onPinPointerDown(view)"
              @dragstart="onPinDragStart($event, view)"
              @dragend="onPinDragEnd($event, view)"
            >
              {{ view.label }}
            </span>
          </UContextMenu>
        </template>
        <template #actions>
          <UDropdownMenu
            :items="pinMenu(view)"
            :content="{ onCloseAutoFocus: keepEditFocus }"
          >
            <UButton
              icon="i-tabler-dots"
              size="xs"
              color="neutral"
              variant="ghost"
              aria-label="Pin options"
            />
          </UDropdownMenu>
        </template>
        <FileNavTree
          :items="view.items"
          :active-key="activeKey"
          :chat-drag="rowChatDrag"
          :expanded="expandedByPin[view.pin.id] ?? []"
          :context-items="treeMenu"
          :editing-key="editing?.key"
          :drop-zones="['before', 'after', 'into']"
          @update:expanded="(keys: string[]) => setExpanded(view.pin.id, keys)"
          @open="open"
          @move="onMove"
        >
          <template #edit>
            <UInput
              v-model="editDraft"
              :aria-label="editPlaceholder"
              size="xs"
              class="w-full"
              :placeholder="editPlaceholder"
              autofocus
              @focus="selectStem"
              @click.stop
              @keydown.stop
              @keydown.enter="commitEdit"
              @keydown.escape="editing = null"
              @blur="commitEdit"
            />
          </template>
        </FileNavTree>
      </ProseNavSection>

      <UEmpty
        v-if="proseStore.configLoaded && pinViews.length === 0"
        icon="i-tabler-binary-tree"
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
                  icon: 'i-tabler-pin',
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
        icon="i-tabler-files"
        :count="looseItems.length"
        tooltip="Open tabs outside any pinned folder"
      >
        <FileNavTree
          :items="looseItems"
          :active-key="activeKey"
          :chat-drag="rowChatDrag"
          :context-items="fileMenu"
          @open="open"
        />
      </ProseNavSection>
    </template>

    <UModal
      v-model:open="deleteOpen"
      :title="pendingDelete?.kind === 'dir' ? 'Move folder to trash' : 'Move doc to trash'"
    >
      <template #body>
        <p class="text-sm text-muted">
          Move <strong class="text-default">{{ pendingDelete?.label }}</strong> to the trash? You
          can restore it from your system's trash.
        </p>
        <UAlert
          v-if="pendingDeleteDirty > 0"
          class="mt-3"
          color="warning"
          variant="subtle"
          icon="i-tabler-alert-triangle"
          :title="`${pendingDeleteDirty} open ${pendingDeleteDirty === 1 ? 'tab has' : 'tabs have'} unsaved changes that will be lost.`"
        />
        <UCheckbox
          v-model="dontAskAgain"
          class="mt-4"
          label="Don't ask again"
        />
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton
            label="Cancel"
            variant="ghost"
            color="neutral"
            @click="pendingDelete = null"
          />
          <UButton
            label="Move to Trash"
            color="error"
            @click="confirmDelete"
          />
        </div>
      </template>
    </UModal>
  </USidebar>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch, watchEffect } from 'vue'
import type { ContextMenuItem } from '@nuxt/ui'
import {
  PROSE_MARKDOWN_RE,
  joinProseRelPath,
  placeInProseOrder,
  sameProseRef,
  sortByProseOrder,
  splitProseRef,
  type ProsePin,
  type ProseRef
} from '@shared/prose'
import { useProseStore } from '@renderer/stores/prose'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useSettingsStore } from '@renderer/stores/settings'
import { useProseFiles } from '@renderer/composables/useProseFiles'
import { useProsePins } from '@renderer/composables/useProsePins'
import { useProseDirs } from '@renderer/composables/useProseDirs'
import { useProsePromote } from '@renderer/composables/useProsePromote'
import { revealInExplorer } from '@renderer/composables/useExplorerReveal'
import { useProseContext, type ProseContextTarget } from '@renderer/composables/useProseContext'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'
import { setPillDragImage } from '@renderer/utils/dragImage'
import { notifyError } from '@renderer/utils/notifyError'
import ProseNavSection from './ProseNavSection.vue'
import ProseSearch from './ProseSearch.vue'
import FileNavTree, {
  type FileNavChatDrag,
  type FileNavItem,
  type FileNavMove
} from '@renderer/components/files/FileNavTree.vue'

/** A navigator row: a file tree row that knows its place under a pin. */
interface ProseNavItem extends FileNavItem {
  ref?: ProseRef
  children?: ProseNavItem[]
}

const proseStore = useProseStore()
const { canPromote } = useProsePromote()
const workspaceStore = useWorkspaceStore()
const settingsStore = useSettingsStore()
const { openDoc } = useProseFiles()
const { refFor, absPathOf, inPin, pinLabel, pinPath, pickAndPin } = useProsePins()
const dirs = useProseDirs()
const proseContext = useProseContext()

function toPosix(p: string): string {
  return p.replace(/\\/g, '/')
}

function basename(p: string): string {
  return p.slice(p.lastIndexOf('/') + 1)
}

function dirOf(p: string): string {
  return p.slice(0, p.lastIndexOf('/'))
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
    icon: 'i-tabler-file-text',
    tooltip: ref.relPath
  }
}

const recentItems = computed(() =>
  proseStore.recent.map(fileItem).filter((i): i is ProseNavItem => i !== null)
)
const favoriteItems = computed(() =>
  proseStore.favorites.map(fileItem).filter((i): i is ProseNavItem => i !== null)
)

// ── Inline name input: rename, new doc, new folder (WS27-6) ─────────────────

type EditState =
  | { kind: 'rename'; key: string; ref: ProseRef; name: string; isFile: boolean }
  | { kind: 'new-doc' | 'new-folder'; key: string; folder: ProseRef; dirPath: string }

const editing = ref<EditState | null>(null)
const editDraft = ref('')

const editPlaceholder = computed(() => {
  if (editing.value?.kind === 'new-doc') return 'Title, or name.md'
  if (editing.value?.kind === 'new-folder') return 'Folder name'
  return undefined
})

// ── Pinned folders ──────────────────────────────────────────────────────────

interface PinView {
  pin: ProsePin
  path: string | null
  label: string
  tooltip: string
  items: ProseNavItem[]
}

/** A non-interactive row; given a folder, drops on it land in that folder. */
function placeholder(
  key: string,
  label: string,
  folder?: { path: string; ref: ProseRef }
): ProseNavItem {
  return { key: `${key}#${label}`, label, kind: 'placeholder', disabled: true, ...folder }
}

function draftItem(absDir: string): ProseNavItem[] {
  const edit = editing.value
  if (!edit || edit.kind === 'rename' || edit.dirPath !== absDir) return []
  const icon = edit.kind === 'new-doc' ? 'i-tabler-file-plus' : 'i-tabler-folder-plus'
  return [{ key: edit.key, label: '', kind: 'draft', icon }]
}

function buildChildren(rootId: string, relDir: string, absDir: string): ProseNavItem[] {
  const folder = { path: absDir, ref: { rootId, relPath: relDir } }
  const listing = dirs.listing(absDir)
  if (!listing) return [placeholder(absDir, 'Loading…', folder)]
  if (listing.state === 'missing') return [placeholder(absDir, 'Folder not found')]
  const entries = sortByProseOrder(
    listing.entries,
    (e) => e.name,
    proseStore.orderFor({ rootId, relPath: relDir })
  )
  const rows = entries.map((e): ProseNavItem => {
    const ref = { rootId, relPath: joinProseRelPath(relDir, e.name) }
    if (e.type === 'file') {
      return {
        key: e.path,
        label: e.name,
        kind: 'file',
        path: e.path,
        ref,
        icon: 'i-tabler-file-text',
        trailingIcon: proseStore.isFavorite(ref) ? 'i-tabler-star' : undefined
      }
    }
    const children = buildChildren(rootId, ref.relPath, e.path)
    // An empty folder has no chevron, so give it a folder icon of its own.
    return children.length > 0
      ? { key: e.path, label: e.name, kind: 'dir', path: e.path, ref, children }
      : {
          key: e.path,
          label: e.name,
          kind: 'dir',
          path: e.path,
          ref,
          icon: 'i-tabler-folder'
        }
  })
  return [...draftItem(absDir), ...rows]
}

const pinViews = computed<PinView[]>(() =>
  proseStore.pins.map((pin) => {
    const folder = workspaceStore.folders.find((f) => f.id === pin.rootId)
    const path = absPathOf(pin)
    const label = pinLabel(pin)
    const tooltip = [folder?.name, pin.relPath].filter(Boolean).join('/')
    let items: ProseNavItem[]
    if (!path || folder?.available === false) items = [placeholder(pin.id, 'Folder unavailable')]
    else items = buildChildren(pin.rootId, pin.relPath, path)
    if (items.length === 0) {
      items = [
        placeholder(
          pin.id,
          'No markdown files',
          path ? { path, ref: { rootId: pin.rootId, relPath: pin.relPath } } : undefined
        )
      ]
    }
    return { pin, path, label, tooltip, items }
  })
)

const searchQuery = ref('')
const pinLabels = computed(() => Object.fromEntries(pinViews.value.map((v) => [v.pin.id, v.label])))

/** The innermost pin holding `path` (a folder or a file). */
function pinViewFor(path: string): PinView | undefined {
  return pinViews.value
    .filter((v) => v.path && (path === v.path || path.startsWith(`${v.path}/`)))
    .sort((a, b) => b.path!.length - a.path!.length)[0]
}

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

/** Open a pin's section and expand the folders down to `dir`. */
function expandTo(dir: string): void {
  const view = pinViewFor(dir)
  if (!view?.path) return
  sectionOpen[view.pin.id] = true
  const expanded = new Set(expandedByPin[view.pin.id] ?? [])
  const before = expanded.size
  for (let d = dir; d.length > view.path.length; d = dirOf(d)) expanded.add(d)
  if (expanded.size !== before) expandedByPin[view.pin.id] = [...expanded]
}

/** Keep expanded folders expanded through a rename or move. */
function rebaseExpanded(from: string, to: string): void {
  for (const [pinId, keys] of Object.entries(expandedByPin)) {
    expandedByPin[pinId] = keys.map((k) =>
      k === from || k.startsWith(`${from}/`) ? to + k.slice(from.length) : k
    )
  }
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
      let dir = dirOf(key)
      while (dir.length > view.path.length) {
        expanded.add(dir)
        dir = dirOf(dir)
      }
      if (expanded.size !== before) expandedByPin[view.pin.id] = [...expanded]
      sectionOpen[view.pin.id] = true
    }
  },
  { immediate: true }
)

// ── Loose tabs: open docs outside every pin ─────────────────────────────────

const looseItems = computed<ProseNavItem[]>(() =>
  proseStore.tabs
    .filter((tab) => !tab.filepath || !inPin(tab.filepath))
    .map((tab) => ({
      key: tab.filepath ? toPosix(tab.filepath) : `tab:${tab.id}`,
      label: tab.filename || tab.title || 'Untitled',
      kind: 'tab',
      tabId: tab.id,
      path: tab.filepath ? toPosix(tab.filepath) : undefined,
      icon: tab.filepath ? 'i-tabler-file-text' : 'i-tabler-file-plus',
      tooltip: tab.filepath || undefined
    }))
)

// ── Open ────────────────────────────────────────────────────────────────────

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

// ── Create, rename (WS27-6) ─────────────────────────────────────────────────

/** Folder of the active doc when it's under a pin. */
function activeFolder(): { ref: ProseRef; path: string } | null {
  const filepath = proseStore.activeTab?.filepath
  if (!filepath) return null
  const dir = dirOf(toPosix(filepath))
  const ref = pinViewFor(dir) ? refFor(dir) : null
  return ref ? { ref, path: dir } : null
}

/** Folder of the active doc when it's under a pin, else the first pin. */
function defaultFolder(): { ref: ProseRef; path: string } | null {
  const active = activeFolder()
  if (active) return active
  const first = pinViews.value.find((v) => v.path)
  return first
    ? { ref: { rootId: first.pin.rootId, relPath: first.pin.relPath }, path: first.path! }
    : null
}

/** New doc with no pinned folder in play: a loose untitled tab, saved later with Save to… (spec D13). */
function newDoc(): void {
  const folder = activeFolder()
  if (folder) startCreate('new-doc', folder)
  else proseStore.newDoc()
}

function startCreate(
  kind: 'new-doc' | 'new-folder',
  folder: { ref: ProseRef; path: string } | null = defaultFolder()
): void {
  if (!folder) {
    notifyError({
      title: kind === 'new-doc' ? "Couldn't create doc" : "Couldn't create folder",
      description: 'There is no pinned folder to create it in. Pin a folder first.',
      icon: 'i-tabler-pin',
      actions: [{ label: 'Pin a folder', icon: 'i-tabler-pin', onClick: () => void pickAndPin() }]
    })
    return
  }
  expandTo(folder.path)
  editDraft.value = ''
  editing.value = { kind, key: `draft:${folder.path}`, folder: folder.ref, dirPath: folder.path }
}

function startRename(item: ProseNavItem): void {
  if (!item.ref) return
  editDraft.value = item.label
  editing.value = {
    kind: 'rename',
    key: item.key,
    ref: item.ref,
    name: item.label,
    isFile: item.kind === 'file'
  }
}

/** Select a doc's name without its extension, so typing replaces just the name. */
function selectStem(e: FocusEvent): void {
  const input = e.target as HTMLInputElement
  if (editing.value?.kind !== 'rename') return
  const dot = editing.value.isFile ? input.value.lastIndexOf('.') : -1
  input.setSelectionRange(0, dot > 0 ? dot : input.value.length)
}

async function commitEdit(): Promise<void> {
  const edit = editing.value
  if (!edit) return
  editing.value = null
  const draft = editDraft.value.trim()
  if (!draft) return
  // A failure reopens the input with what was typed, so it can be fixed.
  const retry = (): void => {
    editDraft.value = draft
    editing.value = edit
  }

  if (edit.kind === 'rename') {
    if (draft === edit.name) return
    // Keep the doc a doc: "Chapter 2" renames chapter-1.md to "Chapter 2.md".
    const ext = edit.name.match(PROSE_MARKDOWN_RE)?.[0]
    const name = edit.isFile && ext && !PROSE_MARKDOWN_RE.test(draft) ? draft + ext : draft
    const from = edit.key
    const moved = await proseStore.moveEntry(
      edit.ref,
      splitProseRef(edit.ref).folder,
      name,
      undefined,
      "Couldn't rename"
    )
    if (!moved) return retry()
    rebaseExpanded(from, toPosix(moved))
    dirs.refresh(dirOf(from))
    return
  }

  if (edit.kind === 'new-folder') {
    const created = await proseStore.createFolder(edit.folder, draft)
    if (!created) return retry()
    dirs.refresh(edit.dirPath)
    return
  }

  const created = await proseStore.createDoc(edit.folder, draft)
  if (!created) return retry()
  dirs.refresh(edit.dirPath)
  const path = toPosix(created)
  await open({ key: path, label: basename(path), kind: 'file', path })
  const tab = proseStore.findByPath(path)
  if (tab) proseStore.focusTitleTabId = tab.id
}

// Palette "Prose: New Doc / New Folder" — handled once pins are known.
watch(
  () => [proseStore.createRequest?.nonce, proseStore.configLoaded] as const,
  () => {
    const request = proseStore.createRequest
    if (!request || !proseStore.configLoaded) return
    proseStore.createRequest = null
    if (request.kind === 'doc') newDoc()
    else startCreate('new-folder')
  },
  { immediate: true }
)

// ── Duplicate, delete ───────────────────────────────────────────────────────

async function duplicate(item: ProseNavItem): Promise<void> {
  if (!item.path || !item.ref) return
  let copy: string
  try {
    copy = toPosix(await window.api.fsDuplicate(item.path))
  } catch (err) {
    notifyError({ title: `Couldn't duplicate ${item.label}`, error: err })
    return
  }
  // In a hand-ordered folder, the copy lands right after the original.
  const { folder, name } = splitProseRef(item.ref)
  const order = proseStore.orderFor(folder)
  if (order.includes(name)) {
    await proseStore.setOrder(folder, placeInProseOrder(order, basename(copy), name, 'after'))
  }
  dirs.refresh(dirOf(item.path))
}

const pendingDelete = ref<ProseNavItem | null>(null)
const dontAskAgain = ref(false)

const deleteOpen = computed({
  get: () => pendingDelete.value !== null,
  set: (open: boolean) => {
    if (!open) pendingDelete.value = null
  }
})

const pendingDeleteDirty = computed(() =>
  pendingDelete.value?.path ? proseStore.dirtyTabsUnder(pendingDelete.value.path).length : 0
)

function askDelete(item: ProseNavItem): void {
  if (!item.path || !item.ref) return
  const skip = settingsStore.get('general.skipDeleteConfirm') as boolean
  // Unsaved edits always get the prompt.
  if (skip && proseStore.dirtyTabsUnder(item.path).length === 0) {
    void trash(item)
    return
  }
  dontAskAgain.value = false
  pendingDelete.value = item
}

async function confirmDelete(): Promise<void> {
  const item = pendingDelete.value
  pendingDelete.value = null
  if (!item) return
  if (dontAskAgain.value) {
    try {
      await settingsStore.set('general.skipDeleteConfirm', true)
    } catch (err) {
      notifyError({ title: "Couldn't save the don't-ask-again choice", error: err })
    }
  }
  await trash(item)
}

async function trash(item: ProseNavItem): Promise<void> {
  if (await proseStore.trashEntry(item.ref!)) dirs.refresh(dirOf(item.path!))
}

// ── Drag and drop: reorder and move (D12) ───────────────────────────────────

/** A folder's children as shown: the order map first, then alphabetical. */
function shownNames(folder: ProseRef, absDir: string): string[] {
  const listing = dirs.listing(absDir)
  const order = proseStore.orderFor(folder)
  if (listing?.state !== 'loaded') return order
  return sortByProseOrder(listing.entries, (e) => e.name, order).map((e) => e.name)
}

async function onMove({ source, target, zone }: FileNavMove<ProseNavItem>): Promise<void> {
  if (!source.ref || !source.path || !target.ref || !target.path) return
  const src = splitProseRef(source.ref)

  let folder: ProseRef
  let folderPath: string
  let order: string[] | undefined
  if (zone === 'into') {
    folder = target.ref
    folderPath = target.path
  } else {
    const anchor = splitProseRef(target.ref)
    folder = anchor.folder
    folderPath = dirOf(target.path)
    order = placeInProseOrder(shownNames(folder, folderPath), src.name, anchor.name, zone)
  }

  // Within its own folder, a drop is a reorder: only prose.json changes.
  if (sameProseRef(src.folder, folder)) {
    if (order) await proseStore.setOrder(folder, order)
    return
  }
  const moved = await proseStore.moveEntry(source.ref, folder, src.name, order)
  if (!moved) return
  rebaseExpanded(source.path, toPosix(moved))
  dirs.refresh(dirOf(source.path))
  dirs.refresh(folderPath)
  if (zone === 'into') expandTo(folderPath)
}

// ── Context menus ───────────────────────────────────────────────────────────

function favoriteEntry(ref: ProseRef): ContextMenuItem {
  const starred = proseStore.isFavorite(ref)
  return {
    label: starred ? 'Remove from Favorites' : 'Add to Favorites',
    icon: starred ? 'i-tabler-star-off' : 'i-tabler-star',
    onSelect: () => void proseStore.setFavorite(ref, !starred)
  }
}

function revealEntry(path: string): ContextMenuItem {
  return {
    label: 'Reveal in Explorer',
    icon: 'i-tabler-folder-search',
    onSelect: () => revealInExplorer(path)
  }
}

function trashEntry(item: ProseNavItem): ContextMenuItem {
  return {
    label: 'Move to Trash…',
    icon: 'i-tabler-trash',
    color: 'error',
    onSelect: () => askDelete(item)
  }
}

function promoteEntry(path: string): ContextMenuItem {
  return {
    label: 'Promote to Wiki…',
    icon: 'i-tabler-book-upload',
    onSelect: () => (proseStore.promotePath = path)
  }
}

function chatEntry(target: ProseContextTarget): ContextMenuItem {
  return {
    label: 'Add to Chat Context',
    icon: 'i-tabler-message-2-plus',
    onSelect: () => void proseContext.addToChat(target)
  }
}

function createEntries(folder: { ref: ProseRef; path: string }): ContextMenuItem[] {
  return [
    {
      label: 'New Doc',
      icon: 'i-tabler-file-plus',
      onSelect: () => startCreate('new-doc', folder)
    },
    {
      label: 'New Folder',
      icon: 'i-tabler-folder-plus',
      onSelect: () => startCreate('new-folder', folder)
    }
  ]
}

/** Recent, Favorites and Loose rows: open, star, reveal; Loose rows can be saved into a pin. */
function fileMenu(item: ProseNavItem): ContextMenuItem[][] {
  const ref = item.ref ?? (item.path ? refFor(item.path) : null)
  const tabId = item.kind === 'tab' ? item.tabId : undefined
  return [
    [
      { label: 'Open', icon: 'i-tabler-file-text', onSelect: () => void open(item) },
      ...(tabId
        ? [
            {
              label: 'Save to…',
              icon: 'i-tabler-folder-up',
              onSelect: () => (proseStore.saveToTabId = tabId)
            }
          ]
        : []),
      ...(ref && item.path
        ? [chatEntry({ kind: 'file', path: item.path, ref, label: item.label })]
        : [])
    ],
    ...(ref ? [[favoriteEntry(ref)]] : []),
    ...(item.path ? [[revealEntry(item.path)]] : [])
  ]
}

/** Rows inside a pinned folder: the full set of file operations. */
function treeMenu(item: ProseNavItem): ContextMenuItem[][] {
  const { ref, path } = item
  if (!ref || !path) return []
  const rename: ContextMenuItem = {
    label: 'Rename',
    icon: 'i-tabler-pencil',
    onSelect: () => startRename(item)
  }
  if (item.kind === 'file') {
    return [
      [
        { label: 'Open', icon: 'i-tabler-file-text', onSelect: () => void open(item) },
        chatEntry({ kind: 'file', path, ref, label: item.label })
      ],
      createEntries({ ref: splitProseRef(ref).folder, path: dirOf(path) }).slice(0, 1),
      [
        rename,
        { label: 'Duplicate', icon: 'i-tabler-copy', onSelect: () => void duplicate(item) },
        favoriteEntry(ref)
      ],
      [revealEntry(path), ...(canPromote(path) ? [promoteEntry(path)] : [])],
      [trashEntry(item)]
    ]
  }
  if (item.kind === 'dir') {
    return [
      createEntries({ ref, path }),
      [chatEntry({ kind: 'dir', path, ref, label: item.label })],
      [rename, { label: 'Pin Folder', icon: 'i-tabler-pin', onSelect: () => void pinPath(path) }],
      [revealEntry(path)],
      [trashEntry(item)]
    ]
  }
  return []
}

const renamingPinId = ref<string | null>(null)
const renameDraft = ref('')

/** A menu action opened an inline input: don't let the closing menu take focus back from it. */
function keepEditFocus(e: Event): void {
  if (editing.value || renamingPinId.value) e.preventDefault()
}

function pinTarget(view: PinView): ProseContextTarget | null {
  if (!view.path) return null
  const ref = { rootId: view.pin.rootId, relPath: view.pin.relPath }
  return { kind: 'dir', path: view.path, ref, label: view.label }
}

// Rows drag onto the chat as context cards (WS27-9): a copy there, a move here.
function rowTarget(item: ProseNavItem): ProseContextTarget | null {
  if ((item.kind !== 'file' && item.kind !== 'dir') || !item.ref || !item.path) return null
  return { kind: item.kind, path: item.path, ref: item.ref, label: item.label }
}

const rowChatDrag: FileNavChatDrag<ProseNavItem> = {
  prefetch: (item) => {
    const target = rowTarget(item)
    if (target) proseContext.prefetch(target)
  },
  card: (item) => {
    const target = rowTarget(item)
    return target ? proseContext.dragCard(target) : null
  },
  ended: (item, dropEffect) => {
    const target = rowTarget(item)
    if (target) proseContext.dragEnded(target, dropEffect)
  }
}

// A pin's title drags onto the chat like a folder row (WS27-9).
function onPinPointerDown(view: PinView): void {
  const target = pinTarget(view)
  if (target) proseContext.prefetch(target)
}

function onPinDragStart(e: DragEvent, view: PinView): void {
  const target = pinTarget(view)
  if (!e.dataTransfer || !target) return
  e.dataTransfer.effectAllowed = 'copy'
  e.dataTransfer.setData(CONTEXT_CARD_MIME, JSON.stringify(proseContext.dragCard(target)))
  e.dataTransfer.setData('text/plain', target.path)
  setPillDragImage(e.dataTransfer, target.label, { tone: 'neutral', offsetX: 0, offsetY: 0 })
}

function onPinDragEnd(e: DragEvent, view: PinView): void {
  const target = pinTarget(view)
  if (target) proseContext.dragEnded(target, e.dataTransfer?.dropEffect ?? 'none')
}

function pinMenu(view: PinView): ContextMenuItem[][] {
  const folder = view.path
    ? { ref: { rootId: view.pin.rootId, relPath: view.pin.relPath }, path: view.path }
    : null
  const target = pinTarget(view)
  return [
    ...(folder ? [createEntries(folder)] : []),
    ...(target ? [[chatEntry(target)]] : []),
    [
      {
        label: 'Rename Pin…',
        icon: 'i-tabler-pencil',
        onSelect: () => {
          renameDraft.value = view.label
          renamingPinId.value = view.pin.id
        }
      }
    ],
    ...(view.path ? [[revealEntry(view.path)]] : []),
    [
      {
        label: 'Unpin',
        icon: 'i-tabler-pin-off',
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
