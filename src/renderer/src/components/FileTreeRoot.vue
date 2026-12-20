<template>
  <div
    ref="rootEl"
    :class="showHeader ? 'border-b border-default/60' : 'flex-1 flex flex-col'"
  >
    <!-- Root section header — only rendered with ≥2 folders (WS19-11). With one
         folder the tree renders flat, pixel-identical to the pre-workspace UI. -->
    <div
      v-if="showHeader"
      class="@container group/root w-full flex items-center gap-1 px-2 py-1 bg-elevated/40 hover:bg-elevated/70 data-[drop=into]:bg-primary/15"
      :data-drop="headerDrop ? 'into' : undefined"
      @dragover="onHeaderDragOver"
      @dragleave="onHeaderDragLeave"
      @drop="onHeaderDrop"
    >
      <button
        type="button"
        class="flex items-center gap-1 min-w-0 flex-1 text-left"
        @click="collapsed = !collapsed"
      >
        <UIcon
          :name="collapsed ? 'i-tabler-chevron-right' : 'i-tabler-chevron-down'"
          class="size-3.5 shrink-0 text-dimmed"
        />
        <span class="type-section-label truncate">
          {{ folder.name }}
        </span>
        <!-- The branch truncates, then gives way entirely below 16rem. -->
        <span
          v-if="branch"
          class="type-micro font-mono text-muted min-w-0 hidden @3xs:flex items-center gap-0.5"
        >
          <UIcon
            name="i-tabler-git-branch"
            class="size-3 shrink-0"
          />
          <span class="truncate">{{ branch }}</span>
        </span>
      </button>
      <UBadge
        v-if="!folder.available"
        color="warning"
        variant="subtle"
        size="sm"
        class="shrink-0"
      >
        Unavailable
      </UBadge>
      <!-- Hover cluster (WS29-6). -->
      <div
        v-if="folder.available"
        class="flex items-center shrink-0 opacity-0 group-hover/root:opacity-100 focus-within:opacity-100"
      >
        <UTooltip
          v-for="tool in rootTools"
          :key="tool.label"
          :text="tool.label"
        >
          <UButton
            :icon="tool.icon"
            size="xs"
            variant="ghost"
            color="neutral"
            :aria-label="tool.label"
            @click="tool.run"
          />
        </UTooltip>
        <UTooltip
          v-if="removable"
          text="Remove folder from workspace"
        >
          <UButton
            icon="i-tabler-x"
            size="xs"
            variant="ghost"
            color="neutral"
            aria-label="Remove folder from workspace"
            @click="removeFolder"
          />
        </UTooltip>
      </div>
    </div>

    <!-- An unavailable root (claimed by another window) shows only its header.
         Collapse only hides the tree when there's a header to re-expand it. -->
    <div
      v-if="folder.available && !(showHeader && collapsed)"
      :class="showHeader ? 'py-1' : 'pt-2 flex-1 flex flex-col'"
      @keydown="onTreeKeydown"
    >
      <FileNavTree
        ref="tree"
        :items="items"
        multiple
        :model-value="explorerSelection"
        :expanded="filtered ? filterExpanded : expanded"
        :highlight="filtered?.highlight"
        :context-items="contextItems"
        :empty-context-items="rootContextItems"
        :editing-key="editing?.key"
        :chat-drag="chatDrag"
        :decorate="decorate"
        :fill="!showHeader"
        :drop-zones="['into']"
        :can-drop="canDrop"
        :root-item="rootItem"
        accept-files
        hover-expand
        @update:model-value="setSelection"
        @update:expanded="setExpanded"
        @open="onOpen"
        @open-aux="onOpenAux"
        @move="onMove"
        @drop-blocked="onDropBlocked"
        @drop-files="onDropFiles"
      >
        <template #edit>
          <UInput
            v-model="editDraft"
            aria-label="Name"
            size="xs"
            class="w-full"
            placeholder="Name…"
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
    </div>

    <UModal
      :open="pendingDelete !== null"
      :title="deleteTitle"
      @update:open="(open: boolean) => !open && (pendingDelete = null)"
    >
      <template #body>
        <p class="text-sm text-muted">
          Are you sure you want to delete <strong>{{ deleteSubject }}</strong>? You can undo it for
          a few seconds, then it goes to the trash.
        </p>
        <div class="mt-4">
          <UCheckbox
            v-model="dontAskAgain"
            label="Don't ask again"
          />
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2">
          <UButton
            label="Cancel"
            variant="ghost"
            color="neutral"
            @click="pendingDelete = null"
          />
          <UButton
            label="Delete"
            variant="solid"
            color="error"
            @click="confirmDelete"
          />
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, watchEffect, nextTick, onBeforeUnmount } from 'vue'
import { useIpcListener } from '@renderer/composables/useIpcListener'
import type { ContextMenuItem } from '@nuxt/ui'
import type { WorkspaceFolder } from '../../../shared/workspace'
import type { ContextCard } from '@shared/contextCards'
import { parseArtifactPath } from '@shared/artifacts'
import FileNavTree, {
  fileNavDragSource,
  type FileNavChatDrag,
  type FileNavFileDrop,
  type FileNavMove,
  type FileNavItem,
  type FileNavOpenVia
} from '@renderer/components/files/FileNavTree.vue'
import { useDirListings, toPosixDir, type DirEntry } from '@renderer/composables/useDirListings'
import { useFileOpen } from '@renderer/composables/useFileOpen'
import { useProsePins } from '@renderer/composables/useProsePins'
import { useArtifactPanel } from '@renderer/composables/useArtifactPanel'
import { explorerRevealTarget, isLiveReveal } from '@renderer/composables/useExplorerReveal'
import { workspacesEnabled } from '@renderer/composables/commands/useWorkspaceCommands'
import {
  basenameOf,
  explorerKindOf,
  explorerFilterQuery,
  explorerRequest,
  explorerSelection,
  isUnderRoot,
  noteExplorerKind
} from '@renderer/composables/useExplorerState'
import { useShortcuts } from '@renderer/composables/useShortcuts'
import {
  copyFiles,
  copyPaths,
  cutFiles,
  fileClipboard,
  fileManagerName,
  isCut,
  pasteInto,
  revealInFileManager,
  stagedDelete,
  transfer
} from '@renderer/composables/useExplorerFileOps'
import { isMac, isPrimaryModifier } from '@shared/platform'
import { matchesNuxtShortcut } from '@renderer/utils/shortcutMatch'
import { fileIcon, directoryIcon } from '@renderer/utils/fileIcon'
import { notifyError } from '@renderer/utils/notifyError'
import { pathContextCard } from '@renderer/utils/pathContextCard'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useGitStore } from '@renderer/stores/git'
import { useSettingsStore } from '@renderer/stores/settings'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import type { GitFileStatusValue } from '@renderer/types'
import type { OpenIntent } from '@renderer/utils/auxOpen'

const props = defineProps<{ folder: WorkspaceFolder; showHeader: boolean }>()

const { openFile } = useFileOpen()
const { openArtifact } = useArtifactPanel()
const { pinPath } = useProsePins()
const workspaceStore = useWorkspaceStore()
const gitStore = useGitStore()
const { resolve } = useShortcuts()
const settingsStore = useSettingsStore()
const contextCardsStore = useContextCardsStore()
const toast = useToast()

const rootEl = ref<HTMLElement | null>(null)
const rootPath = computed(() => toPosixDir(props.folder.path))

// Collapse only exists as a header affordance (multi-root). If a root loses its
// header — the workspace drops back to a single folder — a stale `collapsed:true`
// would hide the tree with no chevron left to expand it, blanking the Explorer.
// Reset it so single-folder always renders its tree flat.
const collapsed = ref(false)
watch(
  () => props.showHeader,
  (hasHeader) => {
    if (!hasHeader) collapsed.value = false
  }
)

// The active repo's branch, shown in its root header. Git is pinned to one active
// repo (the primary-root bet), so only that root shows a branch — the matching
// folder, or the synthetic worktree root when a worktree is active (WS19-13).
const branch = computed(() => {
  const ar = workspaceStore.activeRepo
  if (!ar) return null
  if (ar.kind === 'folder') return ar.folderId === props.folder.id ? gitStore.branch : null
  return ar.path === props.folder.path ? gitStore.branch : null
})

// The PM root owns .kleron/ + chat.db and can't be removed (main refuses it), so
// it shows no remove affordance.
const isPmRoot = computed(() => workspaceStore.pmRootId === props.folder.id)

// The active worktree renders as a synthetic root (WS19-13) — it isn't a folder,
// so it offers no "remove from workspace"; deselect it from the Picker instead.
const isWorktreeRoot = computed(() => props.folder.id.startsWith('worktree:'))

const removable = computed(() => !isPmRoot.value && !isWorktreeRoot.value && workspacesEnabled())

async function removeFolder(): Promise<void> {
  let result: Awaited<ReturnType<typeof workspaceStore.removeFolder>>
  try {
    result = await workspaceStore.removeFolder(props.folder.id)
  } catch (error) {
    notifyError({ title: `Couldn't remove ${props.folder.name} from the workspace`, error })
    return
  }
  if (!result.ok) {
    toast.add({
      title: 'Could not remove folder',
      description:
        result.reason === 'pm-root'
          ? 'The primary folder can’t be removed from the workspace.'
          : 'The folder could not be removed.',
      color: 'warning',
      icon: 'i-tabler-folder-x'
    })
  }
}

// ── Tree ────────────────────────────────────────────────────────────────────
// Per-root listings and expansion (WS19-11): one root's state never touches another's.

function gitStatusOf(path: string, isFile: boolean): GitFileStatusValue | null {
  // The git store resolves each path's owning root itself (WS19-12), so a node in
  // any workspace root — not just the active repo — gets coloured and dimmed.
  return isFile ? gitStore.getFileStatus(path) : gitStore.getDirStatus(path)
}

const dirs = useDirListings({
  hide: (e: DirEntry) =>
    !!settingsStore.get('explorer.hideIgnoredFiles') &&
    gitStatusOf(e.path, e.type === 'file') === 'ignored'
})

const expanded = ref<string[]>([])

type Edit =
  | { kind: 'rename'; key: string; path: string; name: string; isFile: boolean }
  | { kind: 'new-file' | 'new-folder'; key: string; dirPath: string }

const editing = ref<Edit | null>(null)
const editDraft = ref('')

function dirOf(p: string): string {
  const i = p.lastIndexOf('/')
  return i > 0 ? p.slice(0, i) : p
}

function placeholder(absDir: string, label: string): FileNavItem {
  return { key: `${absDir}#${label}`, label, kind: 'placeholder', disabled: true, path: absDir }
}

function draftItem(absDir: string): FileNavItem[] {
  const edit = editing.value
  if (!edit || edit.kind === 'rename' || edit.dirPath !== absDir) return []
  const icon = edit.kind === 'new-file' ? 'i-tabler-file-plus' : 'i-tabler-folder-plus'
  return [{ key: edit.key, label: '', kind: 'draft', icon }]
}

function buildChildren(absDir: string): FileNavItem[] {
  const listing = dirs.listing(absDir)
  if (!listing) return [placeholder(absDir, 'Loading…')]
  if (listing.state === 'missing') return [placeholder(absDir, 'Folder not found')]
  const rows = listing.entries.map((e): FileNavItem => {
    noteExplorerKind(e.path, e.type === 'file' ? 'file' : 'dir')
    if (e.type === 'file') {
      return { key: e.path, label: e.name, kind: 'file', path: e.path, icon: fileIcon(e.name) }
    }
    const children = buildChildren(e.path)
    return {
      key: e.path,
      label: e.name,
      kind: 'dir',
      path: e.path,
      icon: directoryIcon(e.name, children.length > 0),
      ...(children.length > 0 ? { children } : {})
    }
  })
  return [...draftItem(absDir), ...rows]
}

const items = computed(() => {
  if (!props.folder.available) return []
  return filtered.value?.items ?? buildChildren(rootPath.value)
})

function setExpanded(keys: string[]): void {
  if (filtered.value) filterExpanded.value = keys
  else expanded.value = keys
}

// ── Name filter (WS29-12) ───────────────────────────────────────────────────
// Matches the root's whole file list, not just loaded folders, and shows the
// hits under their folders, all expanded. The ordinary expansion is untouched,
// so clearing the filter puts the tree back as it was.

const FILTER_LIMIT = 200

const filterQuery = computed(() => explorerFilterQuery.value.trim().toLowerCase())
const allFiles = ref<string[] | null>(null)
let filesFor: string | null = null

async function loadAllFiles(root: string): Promise<void> {
  try {
    const list = await window.api.fsListAllFiles(props.folder.path)
    if (filesFor === root) allFiles.value = list.map((p) => p.replace(/\\/g, '/'))
  } catch (err) {
    if (filesFor !== root) return
    allFiles.value = []
    notifyError({ title: `Couldn't list the files in ${props.folder.name} to filter`, error: err })
  }
}

watch(
  [filterQuery, rootPath, () => props.folder.available] as const,
  ([query, root, available]) => {
    if (!query || !available) {
      allFiles.value = null
      filesFor = null
      return
    }
    if (filesFor === root) return
    filesFor = root
    void loadAllFiles(root)
  },
  { immediate: true }
)

// Files created or removed while filtering show up without retyping.
let filterReload: ReturnType<typeof setTimeout> | null = null
useIpcListener(window.api.onFsChanged, ({ dirs }) => {
  if (!filesFor || !dirs.some((dir) => isUnderRoot(toPosixDir(dir), rootPath.value))) return
  if (filterReload) clearTimeout(filterReload)
  const root = filesFor
  filterReload = setTimeout(() => void loadAllFiles(root), 300)
})
onBeforeUnmount(() => {
  if (filterReload) clearTimeout(filterReload)
})

interface FilterNode {
  dirs: Map<string, FilterNode>
  files: string[]
}

const filtered = computed(() => {
  const query = filterQuery.value
  const files = allFiles.value
  if (!query || !files) return null
  const tokens = query.split(/\s+/)
  const top: FilterNode = { dirs: new Map(), files: [] }
  let hits = 0
  for (const rel of files) {
    const lower = rel.toLowerCase()
    if (!tokens.every((t) => lower.includes(t))) continue
    const parts = rel.split('/')
    let node = top
    for (const part of parts.slice(0, -1)) {
      let next = node.dirs.get(part)
      if (!next) node.dirs.set(part, (next = { dirs: new Map(), files: [] }))
      node = next
    }
    node.files.push(parts[parts.length - 1])
    if (++hits >= FILTER_LIMIT) break
  }

  const dirKeys: string[] = []
  const build = (node: FilterNode, absDir: string): FileNavItem[] => {
    const folders = [...node.dirs.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, child]): FileNavItem => {
        const path = `${absDir}/${name}`
        dirKeys.push(path)
        noteExplorerKind(path, 'dir')
        const children = build(child, path)
        return {
          key: path,
          label: name,
          kind: 'dir',
          path,
          icon: directoryIcon(name, children.length > 0),
          children
        }
      })
    const leaves = [...node.files]
      .sort((a, b) => a.localeCompare(b))
      .map((name): FileNavItem => {
        const path = `${absDir}/${name}`
        noteExplorerKind(path, 'file')
        return { key: path, label: name, kind: 'file', path, icon: fileIcon(name) }
      })
    return [...folders, ...leaves]
  }
  const built = build(top, rootPath.value)
  const items = built.length > 0 ? built : [placeholder(rootPath.value, 'No matching files')]
  if (hits >= FILTER_LIMIT) {
    items.push(placeholder(rootPath.value, `Showing the first ${FILTER_LIMIT} matches`))
  }
  // Mark the longest term: it's the one most likely to sit in a name.
  const highlight = [...tokens].sort((a, b) => b.length - a.length)[0]
  return { items, dirKeys, highlight }
})

// Every folder on the way to a hit opens; collapsing one sticks until the hits change.
const filterExpanded = ref<string[]>([])
watch(
  () => filtered.value?.dirKeys,
  (keys) => (filterExpanded.value = keys ?? [])
)

// Fetch the root listing and every expanded folder's.
watchEffect(() => {
  if (!props.folder.available) return
  dirs.ensure(rootPath.value)
  for (const key of expanded.value) dirs.ensure(key)
})

/** Expand the folders between the root and `dir` (inclusive). */
function expandTo(dir: string): void {
  const next = new Set(expanded.value)
  const before = next.size
  for (let d = dir; d.length > rootPath.value.length; d = dirOf(d)) next.add(d)
  if (next.size !== before) expanded.value = [...next]
}

/** Keep expanded folders expanded through a rename. */
function rebaseExpanded(from: string, to: string): void {
  expanded.value = expanded.value.map((k) =>
    k === from || k.startsWith(`${from}/`) ? to + k.slice(from.length) : k
  )
}

// ── Selection and keys (WS29-7) ────────────────────────────────────────────
// One selection across every root; FileExplorer keeps it on the active file.

const tree = ref<{ focusedKey: () => string | null } | null>(null)

function setSelection(keys: string[]): void {
  explorerSelection.value = keys
}

function findItem(list: FileNavItem[], key: string): FileNavItem | undefined {
  for (const item of list) {
    if (item.key === key) return item
    const hit = item.children && findItem(item.children, key)
    if (hit) return hit
  }
  return undefined
}

/** The selection when it holds `key` (or no key is given), else just `key`. */
function targetsFor(key?: string | null): string[] {
  const selected = explorerSelection.value
  if (!key) return selected
  return selected.includes(key) ? selected : [key]
}

// Panel-scoped: the bindings only act while focus is in this tree, so F2 and
// Delete keep their meaning in the editor and chat.
function onTreeKeydown(e: KeyboardEvent): void {
  const target = e.target as HTMLElement
  if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) {
    return
  }
  const focused = tree.value?.focusedKey() ?? null
  const renameKey = resolve('explorer.rename')
  if (renameKey && matchesNuxtShortcut(e, renameKey)) {
    const item = focused ? findItem(items.value, focused) : undefined
    if (!item) return
    e.preventDefault()
    startRename(item)
    return
  }
  const deleteKey = resolve('explorer.delete')
  if (deleteKey && matchesNuxtShortcut(e, deleteKey)) {
    const paths = targetsFor(focused)
    if (paths.length === 0) return
    e.preventDefault()
    requestDelete(paths)
    return
  }
  // The file clipboard (WS29-10): Ctrl/Cmd+X, C, V, as in every file manager.
  if (!isPrimaryModifier(e) || (isMac() ? e.ctrlKey : e.metaKey) || e.shiftKey || e.altKey) return
  const key = e.key.toLowerCase()
  if (key === 'x' || key === 'c') {
    const paths = targetsFor(focused)
    if (paths.length === 0) return
    e.preventDefault()
    if (key === 'x') cutFiles(paths)
    else copyFiles(paths)
  } else if (key === 'v' && fileClipboard.value) {
    e.preventDefault()
    const item = focused ? findItem(items.value, focused) : undefined
    void paste(item ? folderOf(item) : rootPath.value)
  }
}

// ── Move, paste, drop (WS29-8, WS29-10, WS29-11) ───────────────────────────

/** The root as a drop target, for its header and the space under the rows. */
const rootItem = computed<FileNavItem>(() => ({
  key: rootPath.value,
  label: props.folder.name,
  kind: 'dir',
  path: rootPath.value
}))

/** The folder a drop or paste onto `item` lands in: a folder itself, or a file's parent. */
function folderOf(item: FileNavItem): string {
  return item.kind === 'file' ? dirOf(item.path!) : item.path!
}

/** Show the results of a move, copy or paste: listings, expansion, selection. */
function settle(done: { from: string; to: string }[], targetDir: string, moved: boolean): void {
  for (const { from, to } of done) {
    if (moved) rebaseExpanded(toPosixDir(from), toPosixDir(to))
    dirs.refresh(dirOf(toPosixDir(from)))
  }
  dirs.refresh(targetDir)
  if (targetDir !== rootPath.value) expandTo(targetDir)
  explorerSelection.value = done.map((d) => toPosixDir(d.to))
}

async function moveInto(sources: string[], targetDir: string): Promise<void> {
  const done = await transfer('move', sources, targetDir)
  if (done?.length) settle(done, targetDir, true)
}

async function paste(targetDir: string): Promise<void> {
  const moved = fileClipboard.value?.mode === 'cut'
  const done = await pasteInto(targetDir)
  if (done?.length) settle(done, targetDir, moved)
}

// Cross-root moves are refused while dragging (D8): no-drop cursor, then a toast.
function canDrop(source: FileNavItem): boolean {
  return !!source.path && isUnderRoot(source.path, rootPath.value)
}

function onDropBlocked(): void {
  toast.add({
    title: "Can't move between workspace folders",
    description: "Moving between workspace folders isn't supported, so copy and paste instead.",
    color: 'warning',
    icon: 'i-tabler-ban'
  })
}

function onMove({ source, target }: FileNavMove<FileNavItem>): void {
  if (!source.path || !target.path) return
  void moveInto(targetsFor(source.key), folderOf(target))
}

/** Copy files dropped from the OS into `targetDir`, with a progress toast for slow ones. */
async function copyIn(files: File[], targetDir: string): Promise<void> {
  const paths = files.map((f) => window.api.pathForFile(f)).filter(Boolean)
  if (paths.length === 0) {
    notifyError({
      title: "Couldn't add the dropped items",
      description: 'They have no file on disk. Save them to a folder first, then drop the files.'
    })
    return
  }
  const label = paths.length === 1 ? basenameOf(toPosixDir(paths[0])) : `${paths.length} items`
  let progress: { id: string | number } | null = null
  const slow = setTimeout(() => {
    progress = toast.add({
      title: `Copying ${label}…`,
      icon: 'i-tabler-loader-2',
      duration: 0
    })
  }, 400)
  try {
    const done = await transfer('copy', paths, targetDir, { reveal: true })
    if (done?.length) settle(done, targetDir, false)
  } finally {
    clearTimeout(slow)
    if (progress) toast.remove((progress as { id: string | number }).id)
  }
}

function onDropFiles({ files, target }: FileNavFileDrop<FileNavItem>): void {
  if (target.path) void copyIn(files, folderOf(target))
}

// The root header takes drops too: rows move to the root, OS files copy in.
const headerDrop = ref(false)
let headerExpandTimer: ReturnType<typeof setTimeout> | null = null

function onHeaderDragOver(e: DragEvent): void {
  if (!props.folder.available) return
  const source = fileNavDragSource()
  const files = !source && !!e.dataTransfer?.types.includes('Files')
  if (!source?.path && !files) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = files ? 'copy' : 'move'
  headerDrop.value = true
  if (collapsed.value && !headerExpandTimer) {
    headerExpandTimer = setTimeout(() => (collapsed.value = false), 600)
  }
}

function onHeaderDragLeave(e: DragEvent): void {
  if ((e.currentTarget as Node).contains(e.relatedTarget as Node | null)) return
  headerDrop.value = false
  if (headerExpandTimer) clearTimeout(headerExpandTimer)
  headerExpandTimer = null
}

function onHeaderDrop(e: DragEvent): void {
  onHeaderDragLeave(e)
  headerDrop.value = false
  const source = fileNavDragSource()
  if (source?.path) {
    e.preventDefault()
    void moveInto(targetsFor(source.key), rootPath.value)
  } else if (e.dataTransfer?.types.includes('Files')) {
    e.preventDefault()
    void copyIn([...e.dataTransfer.files], rootPath.value)
  }
}

// ── Root tools (WS29-6) ────────────────────────────────────────────────────

/** Re-read the root and every expanded folder now, ahead of the watcher. */
function refreshAll(): void {
  dirs.refresh(rootPath.value)
  for (const key of expanded.value) dirs.refresh(key)
}

const rootTools = [
  { label: 'New File', icon: 'i-tabler-file-plus', run: () => startCreate('new-file') },
  { label: 'New Folder', icon: 'i-tabler-folder-plus', run: () => startCreate('new-folder') },
  { label: 'Refresh', icon: 'i-tabler-refresh', run: refreshAll },
  { label: 'Collapse All', icon: 'i-tabler-caret-up-down', run: () => (expanded.value = []) }
]

// Commands from outside the tree. Root commands name their root; rename and
// delete go to the root holding the first selected row, so exactly one acts.
watch(
  () => explorerRequest.value?.nonce,
  () => {
    const request = explorerRequest.value
    if (!request) return
    if (request.rootId !== null) {
      if (request.rootId !== props.folder.id || !props.folder.available) return
      if (request.action === 'refresh') refreshAll()
      else if (request.action === 'collapse-all') expanded.value = []
      else if (request.action === 'new-file' || request.action === 'new-folder') {
        const dir =
          request.dir && isUnderRoot(request.dir, rootPath.value) ? request.dir : undefined
        startCreate(request.action, dir)
      }
      return
    }
    const first = explorerSelection.value[0]
    if (!first || !isUnderRoot(first, rootPath.value)) return
    if (request.action === 'delete') {
      requestDelete(explorerSelection.value)
      return
    }
    if (request.action !== 'rename') return
    const item = findItem(items.value, first)
    if (item) startRename(item)
  }
)

const revealedKey = ref<string | null>(null)
let revealTimer: ReturnType<typeof setTimeout> | null = null

const GIT_COLORS: Partial<Record<GitFileStatusValue, string>> = {
  new: 'text-info',
  staged: 'text-info',
  modified: 'text-warning',
  staged_modified: 'text-success',
  untracked: 'text-success'
}

function decorate(item: FileNavItem): string | undefined {
  if (!item.path || (item.kind !== 'file' && item.kind !== 'dir')) return undefined
  const status = gitStatusOf(item.path, item.kind === 'file')
  const classes = [status ? GIT_COLORS[status] : undefined]
  // Ignored entries read as inert rather than merely faint: the whole row
  // dims, so the icon fades with the name.
  if (status === 'ignored') classes.push('opacity-40 italic')
  if (item.key === revealedKey.value) classes.push('ring-1 ring-inset ring-primary')
  // A cut row waits for its paste (WS29-10).
  if (isCut(item.path)) classes.push('opacity-50')
  return classes.filter(Boolean).join(' ') || undefined
}

// Reveal in Explorer (WS27-6): open the root and each folder on the way to the
// target, then scroll its row into view and outline it briefly.
watch(
  explorerRevealTarget,
  async (target) => {
    if (!isLiveReveal(target)) return
    if (!target.path.startsWith(`${rootPath.value}/`)) return
    collapsed.value = false
    expandTo(dirOf(target.path))
    // The row shows once its folder's listing lands.
    for (let i = 0; i < 20; i++) {
      await nextTick()
      const row = rootEl.value?.querySelector<HTMLElement>(
        `[data-file-key="${CSS.escape(target.path)}"]`
      )
      if (row) {
        row.scrollIntoView({ block: 'nearest' })
        revealedKey.value = target.path
        if (revealTimer) clearTimeout(revealTimer)
        revealTimer = setTimeout(() => (revealedKey.value = null), 1500)
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  },
  { immediate: true }
)

// ── Open ────────────────────────────────────────────────────────────────────
// Single click previews; a second click within 200 ms opens the file pinned.

let clickTimer: ReturnType<typeof setTimeout> | null = null
let clickKey: string | null = null

function onOpen(item: FileNavItem, via: FileNavOpenVia): void {
  if (item.kind !== 'file' || !item.path) return
  const path = item.path
  // Enter opens pinned, Space previews (WS29-7).
  if (via !== 'pointer') {
    void openFile(path, { preview: via === 'space' })
    return
  }
  if (clickTimer !== null && clickKey === item.key) {
    clearTimeout(clickTimer)
    clickTimer = null
    void openFile(path, { preview: false })
    return
  }
  if (clickTimer !== null) clearTimeout(clickTimer)
  clickKey = item.key
  clickTimer = setTimeout(() => {
    clickTimer = null
    void openFile(path, { preview: true })
  }, 200)
}

/** Middle-click opens pinned, reusing a tab; Shift+middle-click a new panel (Q5). */
function onOpenAux(item: FileNavItem, intent: OpenIntent): void {
  if (item.kind !== 'file' || !item.path) return
  void openFile(item.path, { preview: false, newPanel: intent.newPanel })
}

onBeforeUnmount(() => {
  if (clickTimer !== null) clearTimeout(clickTimer)
  if (revealTimer !== null) clearTimeout(revealTimer)
})

// ── Drag to chat ────────────────────────────────────────────────────────────

function contextCard(item: FileNavItem): ContextCard | null {
  if (!item.path) return null
  return pathContextCard({
    path: item.path,
    label: item.label,
    panelId: 'file-explorer',
    kind: item.kind === 'dir' ? 'dir' : 'file'
  })
}

const chatDrag: FileNavChatDrag = { card: contextCard }

// ── Create, rename ──────────────────────────────────────────────────────────

function startCreate(kind: 'new-file' | 'new-folder', dirPath: string = rootPath.value): void {
  if (dirPath !== rootPath.value) expandTo(dirPath)
  collapsed.value = false
  editDraft.value = ''
  editing.value = { kind, key: `draft:${dirPath}`, dirPath }
}

function startRename(item: FileNavItem): void {
  if (!item.path) return
  editDraft.value = item.label
  editing.value = {
    kind: 'rename',
    key: item.key,
    path: item.path,
    name: item.label,
    isFile: item.kind === 'file'
  }
}

/** Select a file's name without its extension, so typing replaces just the name. */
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
    const parent = dirOf(edit.path)
    const to = `${parent}/${draft}`
    try {
      await window.api.fsRename(edit.path, to)
    } catch (err) {
      notifyError({ title: `Couldn't rename ${edit.name}`, error: err })
      return retry()
    }
    rebaseExpanded(edit.path, to)
    dirs.refresh(parent)
    return
  }

  const isFile = edit.kind === 'new-file'
  try {
    if (isFile) {
      const created = await window.api.fsCreateFile(edit.dirPath, draft)
      dirs.refresh(edit.dirPath)
      await openFile(created)
    } else {
      await window.api.fsCreateDir(edit.dirPath, draft)
      dirs.refresh(edit.dirPath)
    }
  } catch (err) {
    notifyError({ title: `Couldn't create ${isFile ? 'file' : 'folder'} ${draft}`, error: err })
    retry()
  }
}

// ── Other row actions ───────────────────────────────────────────────────────

async function duplicate(item: FileNavItem): Promise<void> {
  if (!item.path) return
  try {
    await window.api.fsDuplicate(item.path)
    dirs.refresh(dirOf(item.path))
  } catch (err) {
    notifyError({ title: `Couldn't duplicate ${item.label}`, error: err })
  }
}

async function openExternal(item: FileNavItem): Promise<void> {
  if (!item.path) return
  try {
    await window.api.editorOpenExternal(item.path)
  } catch (err) {
    notifyError({ title: `Couldn't open ${item.label} externally`, error: err })
  }
}

/** A multi-selection's rows as the cards pinning builds. */
function pathCards(paths: string[]): ContextCard[] {
  return paths.flatMap(
    (path) =>
      contextCard({ key: path, label: basenameOf(path), kind: explorerKindOf(path), path }) ?? []
  )
}

function pinToChat(item: FileNavItem): void {
  const card = contextCard(item)
  if (card) contextCardsStore.add(card)
}

// ── Delete ──────────────────────────────────────────────────────────────────

const pendingDelete = ref<string[] | null>(null)
const dontAskAgain = ref(false)

const deleteTitle = computed(() => {
  const paths = pendingDelete.value ?? []
  if (paths.length > 1) return `Delete ${paths.length} items`
  return explorerKindOf(paths[0] ?? '') === 'dir' ? 'Delete folder' : 'Delete file'
})

const deleteSubject = computed(() => {
  const paths = pendingDelete.value ?? []
  return paths.length > 1 ? `${paths.length} items` : basenameOf(paths[0] ?? '')
})

function requestDelete(paths: string[]): void {
  if (paths.length === 0) return
  if (settingsStore.get('general.skipDeleteConfirm')) {
    void remove(paths)
    return
  }
  dontAskAgain.value = false
  pendingDelete.value = paths
}

async function confirmDelete(): Promise<void> {
  const paths = pendingDelete.value
  pendingDelete.value = null
  if (!paths) return
  if (dontAskAgain.value) await settingsStore.set('general.skipDeleteConfirm', true)
  await remove(paths)
}

// Staged delete (WS29-9): the items wait in a holding folder behind an Undo
// toast, then go to the OS trash. Their editor tabs close (D12).
async function remove(paths: string[]): Promise<void> {
  const seconds = Number(settingsStore.get('explorer.deleteUndoSeconds')) || 8
  if (!(await stagedDelete(paths, seconds))) return
  for (const path of paths) dirs.refresh(dirOf(path))
  const gone = (k: string): boolean => paths.some((p) => isUnderRoot(k, p))
  explorerSelection.value = explorerSelection.value.filter((k) => !gone(k))
  expanded.value = expanded.value.filter((k) => !gone(k))
}

// ── Context menus ───────────────────────────────────────────────────────────

/**
 * Artifact affordances (WS14-10). An artifact is a directory of opaque `vN`
 * files, so clicking one is ambiguous by default: the directory only expands,
 * and the version files are agent-authored markup nobody wants raw. These two
 * entries make both intents explicit — render it, or read the source.
 */
function artifactItems(item: FileNavItem): ContextMenuItem[] {
  const target = item.path ? parseArtifactPath(item.path) : null
  if (!target) return []
  const entries: ContextMenuItem[] = [
    {
      label: target.version === null ? 'Open Artifact' : `Open Artifact (v${target.version})`,
      icon: 'i-tabler-category',
      onSelect: () => void openArtifact(target)
    }
  ]
  if (item.kind === 'file') {
    entries.push({
      label: 'Open Source in Editor',
      icon: 'i-tabler-file-code',
      onSelect: () => void openFile(item.path!, { preview: false, raw: true })
    })
  }
  return entries
}

/** Only what applies to every row of a multi-selection. */
function selectionItems(paths: string[]): ContextMenuItem[][] {
  const n = paths.length
  return [
    [
      {
        label: `Pin ${n} to Chat`,
        icon: 'i-tabler-pin',
        onSelect: () => {
          for (const card of pathCards(paths)) contextCardsStore.add(card)
        }
      }
    ],
    [
      { label: `Cut ${n} Items`, icon: 'i-tabler-scissors', onSelect: () => cutFiles(paths) },
      { label: `Copy ${n} Items`, icon: 'i-tabler-copy', onSelect: () => copyFiles(paths) }
    ],
    [
      {
        label: 'Copy Paths',
        icon: 'i-tabler-clipboard-copy',
        onSelect: () => void copyPaths(paths, false)
      },
      {
        label: 'Copy Relative Paths',
        icon: 'i-tabler-clipboard',
        onSelect: () => void copyPaths(paths, true)
      }
    ],
    [
      {
        label: `Delete ${n} Items`,
        icon: 'i-tabler-trash',
        color: 'error',
        onSelect: () => requestDelete(paths)
      }
    ]
  ]
}

function contextItems(item: FileNavItem): ContextMenuItem[][] {
  if (item.kind !== 'file' && item.kind !== 'dir') return []
  const selected = explorerSelection.value
  if (selected.length > 1 && selected.includes(item.key)) return selectionItems(selected)
  const artifact = artifactItems(item)
  const head = artifact.length > 0 ? [artifact] : []
  const deleteItem: ContextMenuItem = {
    label: item.kind === 'dir' ? 'Delete Folder' : 'Delete File',
    icon: 'i-tabler-trash',
    color: 'error',
    onSelect: () => requestDelete([item.path!])
  }
  const path = item.path!
  const clipboard: ContextMenuItem[] = [
    { label: 'Cut', icon: 'i-tabler-scissors', onSelect: () => cutFiles([path]) },
    { label: 'Copy', icon: 'i-tabler-copy', onSelect: () => copyFiles([path]) },
    pasteItem(folderOf(item))
  ]
  const paths: ContextMenuItem[] = [
    {
      label: 'Copy Path',
      icon: 'i-tabler-clipboard-copy',
      onSelect: () => void copyPaths([path], false)
    },
    {
      label: 'Copy Relative Path',
      icon: 'i-tabler-clipboard',
      onSelect: () => void copyPaths([path], true)
    },
    {
      label: `Reveal in ${fileManagerName()}`,
      icon: 'i-tabler-folder-search',
      onSelect: () => void revealInFileManager(path)
    }
  ]

  if (item.kind === 'file') {
    return [
      ...head,
      [{ label: 'Pin to Chat', icon: 'i-tabler-pin', onSelect: () => pinToChat(item) }],
      [
        {
          label: 'Open in External Editor',
          icon: 'i-tabler-external-link',
          onSelect: () => void openExternal(item)
        }
      ],
      clipboard,
      paths,
      [
        { label: 'Rename', icon: 'i-tabler-pencil', onSelect: () => startRename(item) },
        {
          label: 'Duplicate',
          icon: 'i-tabler-copy-plus',
          onSelect: () => void duplicate(item)
        }
      ],
      [deleteItem]
    ]
  }

  return [
    ...head,
    [
      { label: 'Pin to Chat', icon: 'i-tabler-pin', onSelect: () => pinToChat(item) },
      {
        label: 'Pin to Prose',
        icon: 'i-tabler-feather',
        onSelect: () => void pinPath(item.path!)
      }
    ],
    [
      {
        label: 'New File',
        icon: 'i-tabler-file-plus',
        onSelect: () => startCreate('new-file', item.path)
      },
      {
        label: 'New Folder',
        icon: 'i-tabler-folder-plus',
        onSelect: () => startCreate('new-folder', item.path)
      }
    ],
    clipboard,
    paths,
    [{ label: 'Rename', icon: 'i-tabler-pencil', onSelect: () => startRename(item) }],
    [deleteItem]
  ]
}

function pasteItem(targetDir: string): ContextMenuItem {
  const clip = fileClipboard.value
  return {
    label: clip && clip.paths.length > 1 ? `Paste ${clip.paths.length} Items` : 'Paste',
    icon: 'i-tabler-clipboard-text',
    disabled: !clip,
    onSelect: () => void paste(targetDir)
  }
}

// Right-click on the empty space below the rows: create or paste at the root.
const rootContextItems = computed<ContextMenuItem[][]>(() => [
  [
    {
      label: 'New File',
      icon: 'i-tabler-file-plus',
      onSelect: () => startCreate('new-file')
    },
    {
      label: 'New Folder',
      icon: 'i-tabler-folder-plus',
      onSelect: () => startCreate('new-folder')
    }
  ],
  [pasteItem(rootPath.value)]
])
</script>
