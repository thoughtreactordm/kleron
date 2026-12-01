<template>
  <div class="flex flex-col h-full overflow-hidden">
    <!-- Files | Search (WS29-12), then the workspace tools. The tools never
         shrink; below 20rem of panel width they fold into one menu so the
         tabs keep their labels. -->
    <div
      v-if="store.currentProject"
      class="@container/explorer-bar px-2 border-b border-default shrink-0 flex items-center gap-1"
    >
      <UTabs
        v-model="explorerTab"
        :items="TABS"
        :content="false"
        variant="link"
        size="xs"
        class="min-w-0"
      />

      <UDropdownMenu
        :items="toolMenuItems"
        size="sm"
        :modal="false"
        :content="{ align: 'end', onCloseAutoFocus: keepInlineFocus }"
        class="ml-auto @xs/explorer-bar:hidden"
      >
        <UButton
          icon="i-lucide-ellipsis"
          size="xs"
          variant="ghost"
          color="neutral"
          aria-label="Explorer tools"
        />
      </UDropdownMenu>

      <div class="ml-auto shrink-0 hidden @xs/explorer-bar:flex items-center gap-0.5">
        <!-- Single folder: no root headers, so the root tools sit here (WS29-6). -->
        <template v-if="soleRoot && explorerTab === 'files'">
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
        <IconButton
          v-if="workspacesEnabled()"
          label="Add folder to workspace"
          icon="i-lucide-folder-plus"
          size="xs"
          variant="ghost"
          color="neutral"
          @click="addFolderToWorkspace"
        />

        <IconButton
          :label="hideIgnoredFiles ? 'Show ignored files' : 'Hide ignored files'"
          :icon="hideIgnoredFiles ? 'i-lucide-eye-off' : 'i-lucide-eye'"
          size="xs"
          variant="ghost"
          :color="hideIgnoredFiles ? 'primary' : 'neutral'"
          @click="hideIgnoredFiles = !hideIgnoredFiles"
        />
      </div>
    </div>

    <!-- v-show, not v-if: the trees keep their expansion across tab switches. -->
    <div
      v-show="explorerTab === 'files'"
      class="flex-1 min-h-0 flex flex-col"
    >
      <div
        v-if="store.currentProject"
        class="px-2 py-1.5 shrink-0"
      >
        <UInput
          v-model="explorerFilter"
          aria-label="Filter files"
          size="xs"
          icon="i-lucide-list-filter"
          :placeholder="`Filter ${workspaceName || 'files'}…`"
          class="w-full"
          @keydown.escape="explorerFilter = ''"
        >
          <template
            v-if="explorerFilter"
            #trailing
          >
            <UButton
              icon="i-lucide-x"
              size="xs"
              color="neutral"
              variant="link"
              aria-label="Clear filter"
              @click="explorerFilter = ''"
            />
          </template>
        </UInput>
      </div>

      <div class="flex-1 min-h-0 overflow-y-auto pb-4">
        <div class="min-h-full flex flex-col">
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

    <FindInFilesPane
      v-show="explorerTab === 'search'"
      class="flex-1 min-h-0 p-2"
    />
  </div>
</template>

<script setup lang="ts">
import IconButton from '@renderer/components/shared/IconButton.vue'
import { computed, onMounted, watch } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import { storeToRefs } from 'pinia'
import { useAppStore } from '@renderer/stores/app'
import { useSettingsStore } from '@renderer/stores/settings'
import { useCodeStore } from '@renderer/stores/code'
import { useProseStore } from '@renderer/stores/prose'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import {
  addFolderToWorkspace,
  workspacesEnabled
} from '@renderer/composables/commands/useWorkspaceCommands'
import { toPosixDir } from '@renderer/composables/useDirListings'
import {
  explorerFilter,
  explorerSelection,
  explorerTab,
  requestExplorerAction
} from '@renderer/composables/useExplorerState'
import FileTreeRoot from './FileTreeRoot.vue'
import FindInFilesPane from './files/FindInFilesPane.vue'

const store = useAppStore()
const settingsStore = useSettingsStore()
const workspaceStore = useWorkspaceStore()
const codeStore = useCodeStore()
const proseStore = useProseStore()

const { displayRoots, name: workspaceName } = storeToRefs(workspaceStore)

const soleRoot = computed(() =>
  displayRoots.value.length === 1 && displayRoots.value[0].available ? displayRoots.value[0] : null
)

const TABS = [
  { label: 'Files', value: 'files', icon: 'i-lucide-files' },
  { label: 'Search', value: 'search', icon: 'i-lucide-text-search' }
]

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

// The same tools as the bar, for when it is too narrow to show them.
const toolMenuItems = computed<DropdownMenuItem[][]>(() => {
  const root = soleRoot.value
  const rootTools: DropdownMenuItem[] =
    root && explorerTab.value === 'files'
      ? ROOT_TOOLS.map((tool) => ({
          label: tool.label,
          icon: tool.icon,
          onSelect: () => requestExplorerAction(tool.action, { rootId: root.id })
        }))
      : []
  const workspaceTools: DropdownMenuItem[] = [
    ...(workspacesEnabled()
      ? [
          {
            label: 'Add folder to workspace',
            icon: 'i-lucide-folder-plus',
            onSelect: addFolderToWorkspace
          }
        ]
      : []),
    {
      label: 'Hide ignored files',
      icon: 'i-lucide-eye-off',
      type: 'checkbox' as const,
      checked: hideIgnoredFiles.value,
      onUpdateChecked: (checked: boolean) => {
        hideIgnoredFiles.value = checked
      }
    }
  ]
  return [rootTools, workspaceTools].filter((group) => group.length > 0)
})

// New File / New Folder open an inline input in the tree; the menu handing
// focus back to its trigger on close would blur it and cancel the create.
function keepInlineFocus(event: Event): void {
  event.preventDefault()
}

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
