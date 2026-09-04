<template>
  <div class="flex flex-col h-full overflow-hidden">
    <!-- Tree body -->
    <div class="flex-1 min-h-0 overflow-y-auto pb-4">
      <div class="min-h-full">
        <!-- Workspace header — shows the workspace name (the sole folder's name
             when single-folder, so it reads identically to before). -->
        <div
          v-if="store.currentProject"
          class="sticky top-0 z-10 px-2 py-1.5 bg-default border-b border-default shrink-0 flex items-center justify-between"
        >
          <div class="min-w-0">
            <div class="text-xs font-medium truncate">{{ workspaceName }}</div>
          </div>

          <div class="flex items-center gap-0.5">
            <UTooltip text="Add folder to workspace">
              <UButton
                icon="i-lucide-folder-plus"
                size="xs"
                variant="ghost"
                color="neutral"
                @click="addFolder"
              />
            </UTooltip>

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

        <!-- One section per workspace root — folders plus the active worktree
             when one is selected (WS19-13). With a single root FileTreeRoot
             renders no section header — the tree is flat, as it has always been. -->
        <FileTreeRoot
          v-for="folder in displayRoots"
          :key="folder.id"
          :folder="folder"
          :show-header="displayRoots.length > 1"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, computed, provide, onMounted } from 'vue'
import type { ComputedRef } from 'vue'
import { storeToRefs } from 'pinia'
import { useAppStore } from '@renderer/stores/app'
import { useMarkdownStore } from '@renderer/stores/markdown'
import { useCodeStore } from '@renderer/stores/code'
import { useInsightsStore } from '@renderer/stores/insights'
import { useSettingsStore } from '@renderer/stores/settings'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useFileOpen } from '@renderer/composables/useFileOpen'
import type { FileNode } from '@renderer/types'
import FileTreeRoot from './FileTreeRoot.vue'
import InsightsPopover from './InsightsPopover.vue'

const store = useAppStore()
const markdownStore = useMarkdownStore()
const codeStore = useCodeStore()
const insightsStore = useInsightsStore()
const settingsStore = useSettingsStore()
const workspaceStore = useWorkspaceStore()
const { openFile } = useFileOpen()
const toast = useToast()
const isInsightsOpen = ref(false)

const { displayRoots, name: workspaceName } = storeToRefs(workspaceStore)

const hideIgnoredFiles = computed({
  get: () => settingsStore.get('explorer.hideIgnoredFiles') as boolean,
  set: (v: boolean) => settingsStore.set('explorer.hideIgnoredFiles', v)
})

// Active file path is GLOBAL — one file is active across the whole workspace, so
// it's provided once here rather than per root (WS19-11). Ditto onFileClick and
// the insights view. Only expandedPaths / refreshDir are per-root (FileTreeRoot).
const activeFilePath: ComputedRef<string | null> = computed(
  () => codeStore.activeTab?.filepath ?? markdownStore.activeTab?.filepath ?? null
)
provide('activeFilePath', activeFilePath)

function onFileClick(node: FileNode, preview: boolean): void {
  void openFile(node.path, { preview })
}
provide('onFileClick', onFileClick)

const insightsActive = computed(() => insightsStore.activeView)
provide('insightsView', insightsActive)

// Keep the workspace mirror in step with project open/close. project:setPath does
// not broadcast workspace:changed, so we refresh explicitly when the project flips.
watch(
  () => store.currentProject?.path,
  () => {
    void workspaceStore.refresh()
  }
)

onMounted(() => {
  insightsStore.init()
  workspaceStore.init()
})

async function addFolder(): Promise<void> {
  const folderPath = await window.api.openFolder()
  if (!folderPath) return
  const result = await workspaceStore.addFolder(folderPath)
  if (result.ok) return
  const reason =
    result.reason === 'claimed'
      ? 'That folder is open in another Kleron window.'
      : result.reason === 'nested'
        ? 'That folder overlaps a folder already in the workspace.'
        : 'That folder is already in the workspace.'
  toast.add({
    title: 'Could not add folder',
    description: reason,
    color: 'warning',
    icon: 'i-lucide-folder-x'
  })
}
</script>
