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

    <!-- Tree body -->
    <div class="flex-1 overflow-y-auto pb-4">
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
          <FileTreeNode v-for="node in rootNodes" :key="node.path" :node="node" :depth="0" />
        </div>
      </template>
    </div>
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
import { useAppStore } from '@renderer/stores/app'
import { useSpecStore } from '@renderer/stores/spec'
import { useCodeStore } from '@renderer/stores/code'
import { useFileSystem } from '@renderer/composables/useFileSystem'
import { useSpecFiles } from '@renderer/composables/useSpecFiles'
import { useFileOpen } from '@renderer/composables/useFileOpen'
import type { FileNode } from '@renderer/types'
import FileTreeNode from './FileTreeNode.vue'

const store = useAppStore()
const specStore = useSpecStore()
const codeStore = useCodeStore()
const { readDirectory, loading, error } = useFileSystem()
const { saveDoc } = useSpecFiles()
const { openFile } = useFileOpen()
const toast = useToast()
const rootNodes = ref<FileNode[]>([])

// Provided to all FileTreeNode descendants so they can refresh when a dir changes
const refreshDir = ref<string | null>(null)
provide('refreshDir', refreshDir)

// Active file path provided so FileTreeNode can highlight the open doc or code tab
const activeFilePath = computed(
  () => specStore.currentDoc?.filepath ?? codeStore.activeTab?.filepath ?? null
)
provide('activeFilePath', activeFilePath)

// Dirty-check modal state
const pendingPath = ref<string | null>(null)
const dirtyModalOpen = ref(false)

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

function getProjectFolderName(path: string): string {
  const segments = path.split(/[/\\]/).filter(Boolean)
  return segments.pop() ?? path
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
  () => loadProject(),
  { immediate: true }
)

let cleanupFsWatcher: (() => void) | null = null

onMounted(() => {
  cleanupFsWatcher = window.api.onFsChanged(({ dir }) => {
    refreshDir.value = dir
    // Reload root nodes when a change occurs directly in the project root
    if (store.currentProject && dir === store.currentProject.path) {
      loadProject()
    }
  })
})

onBeforeUnmount(() => {
  cleanupFsWatcher?.()
})

function onInsightsClick(): void {
  toast.add({
    title: 'Insights Mode',
    description: 'Insights mode is coming in a future update.',
    color: 'neutral'
  })
}
</script>
