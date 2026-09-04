<template>
  <div class="flex flex-col h-full overflow-hidden">
    <!-- Panel header
    <div class="flex items-center justify-between px-3 py-1 border-b border-default shrink-0">
      <span class="type-panel-title text-muted">Explorer</span>
      <div class="flex items-center gap-1">
        
      </div>
    </div> -->

    <!-- Tree body — right-clicking empty area shows root-level New File / New Folder -->
    <div class="flex-1 min-h-0 overflow-y-auto pb-4">
      <UContextMenu
        :items="rootContextItems"
        class="min-h-full"
      >
        <div>
          <div
            v-if="loading"
            class="px-3 py-2 text-xs text-muted"
          >
            Loading...
          </div>
          <div
            v-else-if="error"
            class="px-3 py-2 text-xs text-error"
          >
            {{ error }}
          </div>
          <template v-else>
            <div
              v-if="store.currentProject"
              class="sticky top-0 z-10 px-2 py-1.5 bg-default border-b border-default shrink-0 flex items-center justify-between"
            >
              <div>
                <div class="text-xs font-medium truncate">{{ projectFolderName }}</div>
                <!-- <div class="text-xs font-light font-mono text-muted truncate mt-0.5">
                  {{ store.currentProject.path }}
                </div> -->
              </div>

              <div class="flex items-center gap-0.5">
                <UTooltip :text="hideIgnoredFiles ? 'Show ignored files' : 'Hide ignored files'">
                  <UButton
                    :icon="hideIgnoredFiles ? 'i-lucide-eye-off' : 'i-lucide-eye'"
                    size="xs"
                    variant="ghost"
                    :color="hideIgnoredFiles ? 'primary' : 'neutral'"
                    @click="hideIgnoredFiles = !hideIgnoredFiles"
                  />
                </UTooltip>

                <InsightsPopover v-model="isInsightsOpen">
                  <UTooltip text="Search with language using Insights">
                    <UButton
                      icon="i-lucide-search-code"
                      size="xs"
                      variant="ghost"
                      :color="insightsStore.activeView ? 'primary' : 'neutral'"
                    />
                  </UTooltip>
                </InsightsPopover>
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
              <FileTreeNode
                v-for="node in visibleRootNodes"
                :key="node.path"
                :node="node"
                :depth="0"
              />
            </div>
          </template>
        </div>
      </UContextMenu>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, computed, provide, onMounted, onBeforeUnmount } from 'vue'
import type { ComputedRef } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { useMarkdownStore } from '@renderer/stores/markdown'
import { useCodeStore } from '@renderer/stores/code'
import { useInsightsStore } from '@renderer/stores/insights'
import { useSettingsStore } from '@renderer/stores/settings'
import { useFileSystem } from '@renderer/composables/useFileSystem'
import { useVisibleNodes } from '@renderer/composables/useVisibleNodes'
import { useFileOpen } from '@renderer/composables/useFileOpen'
import type { FileNode } from '@renderer/types'
import type { ContextMenuItem } from '@nuxt/ui'
import FileTreeNode from './FileTreeNode.vue'
import InsightsPopover from './InsightsPopover.vue'

const store = useAppStore()
const markdownStore = useMarkdownStore()
const codeStore = useCodeStore()
const insightsStore = useInsightsStore()
const settingsStore = useSettingsStore()
const { readDirectory, loading, error } = useFileSystem()
const { openFile } = useFileOpen()
const toast = useToast()
const rootNodes = ref<FileNode[]>([])
const visibleRootNodes = useVisibleNodes(rootNodes)
const isInsightsOpen = ref(false)

const hideIgnoredFiles = computed({
  get: () => settingsStore.get('explorer.hideIgnoredFiles') as boolean,
  set: (v: boolean) => settingsStore.set('explorer.hideIgnoredFiles', v)
})

// Provided to all FileTreeNode descendants so they can refresh when a dir changes
const refreshDir = ref<string | null>(null)
provide('refreshDir', refreshDir)

// Track which directories are expanded so tree state survives re-renders
const expandedPaths = ref(new Set<string>())
provide('expandedPaths', expandedPaths)

// Active file path provided so FileTreeNode can highlight the open markdown file
const activeFilePath: ComputedRef<string | null> = computed(
  () => codeStore.activeTab?.filepath ?? markdownStore.activeTab?.filepath ?? null
)
provide('activeFilePath', activeFilePath)

// Insights view provided to FileTreeNode for filtering/highlighting
const insightsActive = computed(() => insightsStore.activeView)
provide('insightsView', insightsActive)

// Root-level inline create state
const rootInlineCreateType = ref<'file' | 'folder' | null>(null)
const rootInlineCreateName = ref('')
const rootCreateInputRef = ref<HTMLInputElement | null>(null)
let rootCreateCancelled = false

async function doOpenFile(filepath: string, options?: { preview?: boolean }): Promise<void> {
  await openFile(filepath, options)
}

// Callback provided to all FileTreeNode descendants for file clicks
function onFileClick(node: FileNode, preview: boolean): void {
  doOpenFile(node.path, { preview })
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

function mergeNodes(existing: FileNode[], incoming: FileNode[]): FileNode[] {
  const existingMap = new Map(existing.map((n) => [n.path, n]))
  const merged: FileNode[] = []
  for (const node of incoming) {
    merged.push(existingMap.get(node.path) ?? node)
  }
  return merged
}

async function refreshRootDir(): Promise<void> {
  if (!store.currentProject) return
  const incoming = await readDirectory(store.currentProject.path)
  rootNodes.value = mergeNodes(rootNodes.value, incoming)
}

watch(
  () => store.currentProject,
  () => {
    loadProject()
  },
  { immediate: true }
)

let cleanupFsWatcher: (() => void) | null = null

onMounted(() => {
  insightsStore.init()
  cleanupFsWatcher = window.api.onFsChanged(({ dir }) => {
    refreshDir.value = dir
    if (store.currentProject && dir === store.currentProject.path) {
      refreshRootDir()
    }
  })
})

onBeforeUnmount(() => {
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
      await openFile(newPath)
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
</script>
