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
            <UTooltip
              v-if="workspacesEnabled()"
              text="Add folder to workspace"
            >
              <UButton
                icon="i-lucide-folder-plus"
                size="xs"
                variant="ghost"
                color="neutral"
                @click="addFolderToWorkspace"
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
import { computed, provide, onMounted } from 'vue'
import type { ComputedRef } from 'vue'
import { storeToRefs } from 'pinia'
import { useAppStore } from '@renderer/stores/app'
import { useProseStore } from '@renderer/stores/prose'
import { useCodeStore } from '@renderer/stores/code'
import { useSettingsStore } from '@renderer/stores/settings'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useFileOpen } from '@renderer/composables/useFileOpen'
import { addFolderToWorkspace, workspacesEnabled } from '@renderer/composables/useWorkspaceCommands'
import type { FileNode } from '@renderer/types'
import FileTreeRoot from './FileTreeRoot.vue'

const store = useAppStore()
const proseStore = useProseStore()
const codeStore = useCodeStore()
const settingsStore = useSettingsStore()
const workspaceStore = useWorkspaceStore()
const { openFile } = useFileOpen()

const { displayRoots, name: workspaceName } = storeToRefs(workspaceStore)

const hideIgnoredFiles = computed({
  get: () => settingsStore.get('explorer.hideIgnoredFiles') as boolean,
  set: (v: boolean) => settingsStore.set('explorer.hideIgnoredFiles', v)
})

// Active file path is GLOBAL — one file is active across the whole workspace, so
// it's provided once here rather than per root (WS19-11). Ditto onFileClick.
// Only expandedPaths / refreshDir are per-root (FileTreeRoot).
const activeFilePath: ComputedRef<string | null> = computed(
  () => codeStore.activeTab?.filepath ?? proseStore.activeTab?.filepath ?? null
)
provide('activeFilePath', activeFilePath)

function onFileClick(node: FileNode, preview: boolean): void {
  void openFile(node.path, { preview })
}
provide('onFileClick', onFileClick)

onMounted(() => {
  workspaceStore.init()
})
</script>
