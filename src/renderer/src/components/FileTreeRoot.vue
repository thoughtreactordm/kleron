<template>
  <div :class="showHeader ? 'border-b border-default/60' : ''">
    <!-- Root section header — only rendered with ≥2 folders (WS19-11). With one
         folder the tree renders flat, pixel-identical to the pre-workspace UI. -->
    <div
      v-if="showHeader"
      class="group/root w-full flex items-center gap-1 px-2 py-1 bg-elevated/40 hover:bg-elevated/70"
    >
      <button
        type="button"
        class="flex items-center gap-1 min-w-0 flex-1 text-left"
        @click="collapsed = !collapsed"
      >
        <UIcon
          :name="collapsed ? 'i-lucide-chevron-right' : 'i-lucide-chevron-down'"
          class="size-3.5 shrink-0 text-dimmed"
        />
        <span class="text-xs font-semibold uppercase tracking-wide truncate">
          {{ folder.name }}
        </span>
        <span
          v-if="branch"
          class="text-[11px] font-mono text-muted truncate flex items-center gap-0.5"
        >
          <UIcon
            name="i-lucide-git-branch"
            class="size-3 shrink-0"
          />
          {{ branch }}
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
      <UTooltip
        v-if="!isPmRoot && !isWorktreeRoot && workspacesEnabled()"
        text="Remove folder from workspace"
      >
        <UButton
          icon="i-lucide-x"
          size="xs"
          variant="ghost"
          color="neutral"
          class="shrink-0 opacity-0 group-hover/root:opacity-100"
          @click="removeFolder"
        />
      </UTooltip>
    </div>

    <!-- An unavailable root (claimed by another window) shows only its header.
         Collapse only hides the tree when there's a header to re-expand it. -->
    <template v-if="folder.available && !(showHeader && collapsed)">
      <UContextMenu
        :items="rootContextItems"
        :class="showHeader ? '' : 'min-h-full'"
      >
        <div :class="showHeader ? 'py-1' : 'pt-2'">
          <!-- Root-level inline create input -->
          <div
            v-if="inlineCreateType"
            class="flex items-center gap-1.5 px-2 py-0.5 text-sm pl-4"
            @contextmenu.stop
          >
            <UIcon
              :name="inlineCreateType === 'file' ? 'i-lucide-file' : 'i-lucide-folder'"
              class="size-4 shrink-0 text-muted"
            />
            <input
              ref="createInputRef"
              v-model="inlineCreateName"
              class="flex-1 min-w-0 bg-transparent outline-none border-b border-primary/50 text-sm"
              placeholder="Name…"
              @keydown="handleCreateKeydown"
              @blur="commitCreate"
            />
          </div>
          <FileTreeNode
            v-for="node in visibleRootNodes"
            :key="node.path"
            :node="node"
            :depth="0"
          />
        </div>
      </UContextMenu>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, provide, onMounted, onBeforeUnmount } from 'vue'
import type { ContextMenuItem } from '@nuxt/ui'
import type { FileNode } from '@renderer/types'
import type { WorkspaceFolder } from '../../../shared/workspace'
import { useFileSystem } from '@renderer/composables/useFileSystem'
import { useVisibleNodes } from '@renderer/composables/useVisibleNodes'
import { useFileOpen } from '@renderer/composables/useFileOpen'
import { explorerRevealTarget, isLiveReveal } from '@renderer/composables/useExplorerReveal'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { workspacesEnabled } from '@renderer/composables/useWorkspaceCommands'
import { useGitStore } from '@renderer/stores/git'
import FileTreeNode from './FileTreeNode.vue'

const props = defineProps<{ folder: WorkspaceFolder; showHeader: boolean }>()

const { readDirectory } = useFileSystem()
const { openFile } = useFileOpen()
const workspaceStore = useWorkspaceStore()
const gitStore = useGitStore()
const toast = useToast()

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

// Per-root tree state — the whole point of this component (WS19-11). expandedPaths
// and refreshDir are provided fresh here so one root's expansion or invalidation
// never touches another's. activeFilePath / onFileClick / insightsView stay global
// and are provided once by FileExplorer.
const rootNodes = ref<FileNode[]>([])
const visibleRootNodes = useVisibleNodes(rootNodes)

const expandedPaths = ref(new Set<string>())
provide('expandedPaths', expandedPaths)

const refreshDir = ref<string | null>(null)
provide('refreshDir', refreshDir)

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

async function removeFolder(): Promise<void> {
  const result = await workspaceStore.removeFolder(props.folder.id)
  if (!result.ok) {
    toast.add({
      title: 'Could not remove folder',
      description:
        result.reason === 'pm-root'
          ? 'The primary folder can’t be removed from the workspace.'
          : 'The folder could not be removed.',
      color: 'warning',
      icon: 'i-lucide-folder-x'
    })
  }
}

async function loadRoot(): Promise<void> {
  if (!props.folder.available) {
    rootNodes.value = []
    return
  }
  rootNodes.value = await readDirectory(props.folder.path)
}

function mergeNodes(existing: FileNode[], incoming: FileNode[]): FileNode[] {
  const existingMap = new Map(existing.map((n) => [n.path, n]))
  return incoming.map((node) => existingMap.get(node.path) ?? node)
}

async function refreshRootDir(): Promise<void> {
  if (!props.folder.available) return
  rootNodes.value = mergeNodes(rootNodes.value, await readDirectory(props.folder.path))
}

watch(
  () => [props.folder.path, props.folder.available] as const,
  () => {
    loadRoot()
  },
  { immediate: true }
)

// Reveal in Explorer (WS27-6): a collapsed root opens so its nodes can expand.
watch(explorerRevealTarget, (target) => {
  if (!isLiveReveal(target)) return
  const root = props.folder.path.replace(/\\/g, '/')
  if (target.path.startsWith(`${root}/`)) collapsed.value = false
})

let cleanupFsWatcher: (() => void) | null = null

onMounted(() => {
  cleanupFsWatcher = window.api.onFsChanged(({ dir, root }) => {
    // The main watcher tags each change with its owning root (WS19-10). Fall back
    // to a prefix test for any legacy untagged event.
    const belongs = root ? root === props.folder.path : isWithinRoot(dir)
    if (!belongs) return
    refreshDir.value = dir
    if (dir === props.folder.path) refreshRootDir()
  })
})

onBeforeUnmount(() => {
  cleanupFsWatcher?.()
})

function isWithinRoot(p: string): boolean {
  const root = props.folder.path
  return p === root || p.startsWith(root + '/') || p.startsWith(root + '\\')
}

// -------------------------------------------------------------------------
// Root-level context menu + inline create (scoped to this folder)
// -------------------------------------------------------------------------

const inlineCreateType = ref<'file' | 'folder' | null>(null)
const inlineCreateName = ref('')
const createInputRef = ref<HTMLInputElement | null>(null)
let createCancelled = false

function startCreate(type: 'file' | 'folder'): void {
  inlineCreateType.value = type
  inlineCreateName.value = ''
  createCancelled = false
  setTimeout(() => createInputRef.value?.focus(), 50)
}

function handleCreateKeydown(e: KeyboardEvent): void {
  if (e.key === 'Enter') {
    e.preventDefault()
    createInputRef.value?.blur()
  } else if (e.key === 'Escape') {
    e.stopPropagation()
    createCancelled = true
    inlineCreateType.value = null
    inlineCreateName.value = ''
  }
}

async function commitCreate(): Promise<void> {
  if (createCancelled) return
  const name = inlineCreateName.value.trim()
  const type = inlineCreateType.value
  inlineCreateType.value = null
  inlineCreateName.value = ''
  if (!name || !type) return

  try {
    if (type === 'file') {
      const newPath = await window.api.fsCreateFile(props.folder.path, name)
      await loadRoot()
      await openFile(newPath)
    } else {
      await window.api.fsCreateDir(props.folder.path, name)
      await loadRoot()
    }
  } catch (e) {
    toast.add({
      title: `Create ${type} failed`,
      description: String(e),
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  }
}

const rootContextItems = computed<ContextMenuItem[][]>(() => [
  [
    {
      label: 'New File',
      icon: 'i-lucide-file-plus',
      onSelect: () => startCreate('file')
    },
    {
      label: 'New Folder',
      icon: 'i-lucide-folder-plus',
      onSelect: () => startCreate('folder')
    }
  ]
])
</script>
