<template>
  <div class="flex flex-col h-full overflow-hidden">
    <!-- Tree body -->
    <div class="flex-1 min-h-0 overflow-y-auto pb-4">
      <div class="min-h-full flex flex-col">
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
            <!-- Single folder: no root headers, so the root tools sit here (WS29-6). -->
            <template v-if="soleRoot">
              <UTooltip
                v-for="tool in ROOT_TOOLS"
                :key="tool.action"
                :text="tool.label"
              >
                <UButton
                  :icon="tool.icon"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  :aria-label="tool.label"
                  @click="requestExplorerAction(tool.action, { rootId: soleRoot.id })"
                />
              </UTooltip>
            </template>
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
import { computed, onMounted, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useAppStore } from '@renderer/stores/app'
import { useSettingsStore } from '@renderer/stores/settings'
import { useCodeStore } from '@renderer/stores/code'
import { useProseStore } from '@renderer/stores/prose'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { addFolderToWorkspace, workspacesEnabled } from '@renderer/composables/useWorkspaceCommands'
import { toPosixDir } from '@renderer/composables/useDirListings'
import { explorerSelection, requestExplorerAction } from '@renderer/composables/useExplorerState'
import FileTreeRoot from './FileTreeRoot.vue'

const store = useAppStore()
const settingsStore = useSettingsStore()
const workspaceStore = useWorkspaceStore()
const codeStore = useCodeStore()
const proseStore = useProseStore()

const { displayRoots, name: workspaceName } = storeToRefs(workspaceStore)

const soleRoot = computed(() =>
  displayRoots.value.length === 1 && displayRoots.value[0].available ? displayRoots.value[0] : null
)

const ROOT_TOOLS = [
  { action: 'new-file', label: 'New File', icon: 'i-lucide-file-plus' },
  { action: 'new-folder', label: 'New Folder', icon: 'i-lucide-folder-plus' },
  { action: 'refresh', label: 'Refresh', icon: 'i-lucide-refresh-cw' },
  { action: 'collapse-all', label: 'Collapse All', icon: 'i-lucide-chevrons-down-up' }
] as const

const hideIgnoredFiles = computed({
  get: () => settingsStore.get('explorer.hideIgnoredFiles') as boolean,
  set: (v: boolean) => settingsStore.set('explorer.hideIgnoredFiles', v)
})

// The active file is the selection unless several rows are picked: switching
// editor tabs moves a single selection along, but never drops a multi-select.
const activePath = computed(() => {
  const path = codeStore.activeTab?.filepath ?? proseStore.activeTab?.filepath ?? null
  return path ? toPosixDir(path) : null
})
watch(
  activePath,
  (path) => {
    if (explorerSelection.value.length <= 1) explorerSelection.value = path ? [path] : []
  },
  { immediate: true }
)

onMounted(() => {
  workspaceStore.init()
})
</script>
