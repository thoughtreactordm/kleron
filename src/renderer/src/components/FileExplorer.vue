<template>
  <div class="flex flex-col h-full overflow-hidden">
    <!-- Panel header -->
    <div class="flex items-center justify-between px-3 py-2 border-b border-default shrink-0">
      <span class="text-xs font-medium uppercase tracking-widest text-muted">Explorer</span>
      <div class="flex items-center gap-1">
        <UButton
          icon="i-lucide-sparkles"
          size="xs"
          variant="ghost"
          color="neutral"
          title="Insights mode"
          @click="onInsightsClick"
        />
      </div>
    </div>

    <!-- Tree body — right-clicking empty area shows root-level New File / New Folder -->
    <UContextMenu :items="rootContextItems" class="flex-1 overflow-hidden">
      <div class="h-full overflow-y-auto pb-4">
        <div v-if="loading" class="px-3 py-2 text-xs text-muted">Loading...</div>
        <div v-else-if="error" class="px-3 py-2 text-xs text-red-500">{{ error }}</div>
        <template v-else>
          <div
            v-if="store.currentProject"
            class="sticky top-0 z-10 px-2 py-1.5 pb-2 bg-default border-b border-default shrink-0"
          >
            <div class="text-xs font-medium truncate">{{ projectFolderName }}</div>
            <div class="text-[10px] font-light font-mono text-muted truncate mt-0.5">
              {{ store.currentProject.path }}
            </div>
          </div>
          <div class="pt-2">
            <!-- Root-level inline create input -->
            <div
              v-if="rootInlineCreateType"
              class="flex items-center gap-1.5 px-2 py-0.5 text-sm pl-4"
              @contextmenu.stop
            >
              <UIcon
                :name="rootInlineCreateType === 'file' ? 'i-lucide-file' : 'i-lucide-folder'"
                class="size-4 shrink-0 text-muted"
              />
              <input
                ref="rootCreateInputRef"
                v-model="rootInlineCreateName"
                class="flex-1 min-w-0 bg-transparent outline-none border-b border-primary/50 text-sm"
                placeholder="Name…"
                @keydown="handleRootCreateKeydown"
                @blur="commitRootCreate"
              />
            </div>
            <FileTreeNode v-for="node in rootNodes" :key="node.path" :node="node" :depth="0" />
          </div>
        </template>
      </div>
    </UContextMenu>
  </div>

  <!-- Unsaved changes modal -->
  <UModal v-model:open="dirtyModalOpen" title="Unsaved changes">
    <template #body>
      <p class="text-sm text-muted">
        You have unsaved changes in the current spec. What would you like to do?
      </p>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton label="Cancel" variant="ghost" color="neutral" @click="onDirtyCancel" />
        <UButton label="Discard" variant="soft" color="error" @click="onDirtyDiscard" />
        <UButton label="Save" variant="solid" color="primary" @click="onDirtySave" />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { ref, watch, computed, provide, onMounted, onBeforeUnmount } from 'vue'
import type { ComputedRef } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { useSpecStore } from '@renderer/stores/spec'
import { useCodeStore } from '@renderer/stores/code'
import { useGitStatusStore } from '@renderer/stores/gitStatus'
import { useFileSystem } from '@renderer/composables/useFileSystem'
import { useSpecFiles } from '@renderer/composables/useSpecFiles'
import { useFileOpen } from '@renderer/composables/useFileOpen'
import { languageFromExt } from '@renderer/utils/languageFromExt'
import type { FileNode } from '@renderer/types'
import type { ContextMenuItem } from '@nuxt/ui'
import FileTreeNode from './FileTreeNode.vue'

const store = useAppStore()
const specStore = useSpecStore()
const codeStore = useCodeStore()
const gitStatusStore = useGitStatusStore()
const { readDirectory, loading, error } = useFileSystem()
const { saveDoc } = useSpecFiles()
const { openFile } = useFileOpen()
const toast = useToast()
const rootNodes = ref<FileNode[]>([])

// Provided to all FileTreeNode descendants so they can refresh when a dir changes
const refreshDir = ref<string | null>(null)
provide('refreshDir', refreshDir)

// Active file path provided so FileTreeNode can highlight the open doc or code tab
const activeFilePath: ComputedRef<string | null> = computed(
  () => specStore.currentDoc?.filepath ?? codeStore.activeTab?.filepath ?? null
)
provide('activeFilePath', activeFilePath)

// Dirty-check modal state
const pendingPath = ref<string | null>(null)
const dirtyModalOpen = ref(false)

// Root-level inline create state
const rootInlineCreateType = ref<'file' | 'folder' | null>(null)
const rootInlineCreateName = ref('')
const rootCreateInputRef = ref<HTMLInputElement | null>(null)
let rootCreateCancelled = false

async function doOpenFile(filepath: string, options?: { preview?: boolean }): Promise<void> {
  await openFile(filepath, options)
}

async function openMdFile(filepath: string): Promise<void> {
  if (specStore.currentDoc?.isDirty) {
    pendingPath.value = filepath
    dirtyModalOpen.value = true
    return
  }
  await doOpenFile(filepath)
}

async function onDirtySave(): Promise<void> {
  try {
    await saveDoc()
  } catch {
    toast.add({ title: 'Save failed', color: 'error', icon: 'i-lucide-alert-circle' })
    return
  }
  const path = pendingPath.value!
  dirtyModalOpen.value = false
  pendingPath.value = null
  await doOpenFile(path)
}

async function onDirtyDiscard(): Promise<void> {
  const path = pendingPath.value!
  dirtyModalOpen.value = false
  pendingPath.value = null
  await doOpenFile(path)
}

function onDirtyCancel(): void {
  dirtyModalOpen.value = false
  pendingPath.value = null
}

// Callback provided to all FileTreeNode descendants for file clicks
function onFileClick(node: FileNode, preview: boolean): void {
  if (node.ext === 'md') {
    openMdFile(node.path)
  } else {
    doOpenFile(node.path, { preview })
  }
}
provide('onFileClick', onFileClick)

function getProjectFolderName(p: string): string {
  const segments = p.split(/[/\\]/).filter(Boolean)
  return segments.pop() ?? p
}

const projectFolderName = computed(() =>
  store.currentProject ? getProjectFolderName(store.currentProject.path) : null
)

async function loadProject(): Promise<void> {
  if (!store.currentProject) {
    rootNodes.value = []
    return
  }
  rootNodes.value = await readDirectory(store.currentProject.path)
}

watch(
  () => store.currentProject,
  (project) => {
    loadProject()
    if (project) gitStatusStore.refresh()
    else gitStatusStore.fileStatuses.clear()
  },
  { immediate: true }
)

let cleanupFsWatcher: (() => void) | null = null
let gitRefreshTimer: ReturnType<typeof setTimeout> | null = null
let unmounted = false

onMounted(() => {
  cleanupFsWatcher = window.api.onFsChanged(({ dir }) => {
    refreshDir.value = dir
    if (store.currentProject && dir === store.currentProject.path) {
      loadProject()
    }
    // Refresh git status on real file changes, but ignore .git/ internal
    // writes (git status itself updates .git/index for mtime caching, which
    // would otherwise create a refresh feedback loop).
    if (!dir.replace(/\\/g, '/').includes('/.git')) {
      if (gitRefreshTimer !== null) clearTimeout(gitRefreshTimer)
      gitRefreshTimer = setTimeout(() => {
        gitRefreshTimer = null
        if (!unmounted) gitStatusStore.refresh()
      }, 300)
    }
  })
})

onBeforeUnmount(() => {
  unmounted = true
  if (gitRefreshTimer !== null) {
    clearTimeout(gitRefreshTimer)
    gitRefreshTimer = null
  }
  cleanupFsWatcher?.()
})

// -------------------------------------------------------------------------
// Root-level context menu + inline create
// -------------------------------------------------------------------------

function startRootCreate(type: 'file' | 'folder'): void {
  rootInlineCreateType.value = type
  rootInlineCreateName.value = ''
  rootCreateCancelled = false
  setTimeout(() => rootCreateInputRef.value?.focus(), 50)
}

function handleRootCreateKeydown(e: KeyboardEvent): void {
  if (e.key === 'Enter') {
    e.preventDefault()
    rootCreateInputRef.value?.blur()
  } else if (e.key === 'Escape') {
    e.stopPropagation()
    rootCreateCancelled = true
    rootInlineCreateType.value = null
    rootInlineCreateName.value = ''
  }
}

async function commitRootCreate(): Promise<void> {
  if (rootCreateCancelled) return
  const name = rootInlineCreateName.value.trim()
  const type = rootInlineCreateType.value
  rootInlineCreateType.value = null
  rootInlineCreateName.value = ''
  if (!name || !type || !store.currentProject) return

  const rootPath = store.currentProject.path
  try {
    if (type === 'file') {
      const newPath = await window.api.fsCreateFile(rootPath, name)
      await loadProject()
      const content = await window.api.fsReadFile(newPath)
      const language = languageFromExt(newPath)
      codeStore.openFile(newPath, content, language)
    } else {
      await window.api.fsCreateDir(rootPath, name)
      await loadProject()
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

const rootContextItems = computed<ContextMenuItem[][]>(() => {
  if (!store.currentProject) return []
  return [
    [
      {
        label: 'New File',
        icon: 'i-lucide-file-plus',
        onSelect: () => startRootCreate('file')
      },
      {
        label: 'New Folder',
        icon: 'i-lucide-folder-plus',
        onSelect: () => startRootCreate('folder')
      }
    ]
  ]
})

function onInsightsClick(): void {
  toast.add({
    title: 'Insights Mode',
    description: 'Insights mode is coming in a future update.',
    color: 'neutral'
  })
}
</script>
