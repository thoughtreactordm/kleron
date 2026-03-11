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
</template>

<script setup lang="ts">
import { ref, watch, computed, provide, onMounted, onBeforeUnmount } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { useFileSystem } from '@renderer/composables/useFileSystem'
import type { FileNode } from '@renderer/types'
import FileTreeNode from './FileTreeNode.vue'

const store = useAppStore()
const { readDirectory, loading, error } = useFileSystem()
const toast = useToast()
const rootNodes = ref<FileNode[]>([])

// Provided to all FileTreeNode descendants so they can refresh when a dir changes
const refreshDir = ref<string | null>(null)
provide('refreshDir', refreshDir)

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
