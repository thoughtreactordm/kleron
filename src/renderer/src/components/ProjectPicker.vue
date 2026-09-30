<template>
  <UPopover
    :open="isProjectPickerOpen"
    :content="{ align: 'start' }"
    @update:open="isProjectPickerOpen = $event"
  >
    <!-- Trigger: [◧] workspace │ ⑂ branch ● ▾ -->
    <button
      type="button"
      class="flex items-center gap-1.5 rounded px-2 py-1 text-xs text-muted hover:bg-elevated hover:text-default transition-colors cursor-pointer max-w-[480px]"
      aria-label="Project picker"
    >
      <UIcon
        name="i-lucide-columns-2"
        class="size-3.5 shrink-0 text-primary"
      />
      <span class="truncate font-medium text-default">{{ workspaceName }}</span>
      <UBadge
        v-if="activeFolderName && activeFolderName !== workspaceName"
        :label="activeFolderName"
        color="secondary"
        variant="subtle"
        size="sm"
        class="shrink-0 max-w-[160px]"
      />
      <template v-if="branchLabel">
        <span class="text-dimmed shrink-0">│</span>
        <UIcon
          name="i-lucide-git-branch"
          class="size-3.5 shrink-0"
        />
        <span class="truncate">{{ branchLabel }}</span>
        <span
          v-if="isDirty"
          class="text-warning shrink-0"
          aria-label="Uncommitted changes"
          >●</span
        >
      </template>
      <UIcon
        name="i-lucide-chevron-down"
        class="size-3.5 shrink-0"
      />
    </button>

    <template #content>
      <div class="w-80 flex flex-col max-h-[70vh]">
        <div class="flex-1 min-h-0 overflow-y-auto py-1.5">
          <!-- Workspace name + rename (multi-root only; single-root shows the
               sole folder's name, renamed via the folder row). -->
          <div
            v-if="isMultiRoot"
            class="px-3 pb-1.5 flex items-center gap-2"
          >
            <UInput
              v-if="renamingWorkspace"
              v-model="workspaceRenameText"
              size="xs"
              autofocus
              class="flex-1"
              @keydown.enter="confirmWorkspaceRename"
              @keydown.esc="renamingWorkspace = false"
              @blur="confirmWorkspaceRename"
            />
            <template v-else>
              <UIcon
                name="i-lucide-columns-2"
                class="size-3.5 shrink-0 text-primary"
              />
              <span class="truncate text-sm font-semibold flex-1">{{ workspaceName }}</span>
              <UTooltip text="Rename workspace">
                <button
                  type="button"
                  class="shrink-0 rounded p-0.5 text-muted hover:bg-accented hover:text-default cursor-pointer"
                  aria-label="Rename workspace"
                  @click="startWorkspaceRename"
                >
                  <UIcon
                    name="i-lucide-pencil"
                    class="size-3.5"
                  />
                </button>
              </UTooltip>
            </template>
          </div>

          <!-- Folders (+ Add Folder) — clicking one makes it the active repo,
               the way back from a selected worktree (WS19-13). -->
          <PickerFoldersSection
            :active="isProjectPickerOpen"
            @close="isProjectPickerOpen = false"
          />

          <!-- Branches + Worktrees — shared with the Git panel mini-picker -->
          <template v-if="branchLabel !== null">
            <div class="mt-1 border-t border-default pt-1.5">
              <PickerBranchesSection
                :active="isProjectPickerOpen"
                @close="isProjectPickerOpen = false"
              />
            </div>
            <div class="mt-1 border-t border-default pt-1.5">
              <PickerWorktreesSection
                :active="isProjectPickerOpen"
                @close="isProjectPickerOpen = false"
              />
            </div>
          </template>

          <!-- Recent — recent workspaces first, then recent projects -->
          <div
            v-if="recentWorkspaces.length > 0"
            class="mt-1 border-t border-default pt-1.5"
          >
            <PickerSectionLabel>Recent Workspaces</PickerSectionLabel>
            <button
              v-for="w in recentWorkspaces"
              :key="w.path"
              type="button"
              class="flex items-center gap-2 w-full px-3 py-1.5 text-sm text-left hover:bg-elevated cursor-pointer"
              :disabled="busy"
              @click="onOpenRecentWorkspace(w)"
            >
              <UIcon
                name="i-lucide-columns-2"
                class="size-4 shrink-0 text-primary"
              />
              <span class="truncate">{{ w.name }}</span>
            </button>
          </div>

          <div
            v-if="recentProjects.length > 0"
            class="mt-1 border-t border-default pt-1.5"
          >
            <PickerSectionLabel>Recent</PickerSectionLabel>
            <button
              v-for="r in recentProjects"
              :key="r.path"
              type="button"
              class="flex items-center gap-2 w-full px-3 py-1.5 text-sm text-left hover:bg-elevated cursor-pointer"
              :disabled="busy"
              @click="onOpenRecent(r)"
            >
              <UIcon
                name="i-lucide-history"
                class="size-4 shrink-0 text-muted"
              />
              <span class="truncate">{{ r.name }}</span>
            </button>
          </div>
        </div>
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { useGitStore } from '@renderer/stores/git'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useProjectPicker } from '@renderer/composables/useProjectPicker'
import PickerSectionLabel from './PickerSectionLabel.vue'
import PickerFoldersSection from './picker/PickerFoldersSection.vue'
import PickerBranchesSection from './picker/PickerBranchesSection.vue'
import PickerWorktreesSection from './picker/PickerWorktreesSection.vue'
import type { RecentProject, RecentWorkspace } from '@renderer/types'

const appStore = useAppStore()
const gitStore = useGitStore()
const workspaceStore = useWorkspaceStore()
const toast = useToast()
const { isProjectPickerOpen } = useProjectPicker()

const branch = computed(() => gitStore.branch)
const isDirty = computed(() => gitStore.isDirty)

// Trigger label: the workspace name (the sole folder's name when single-root),
// falling back to the open project's name.
const workspaceName = computed(
  () => workspaceStore.name ?? appStore.currentProject?.name ?? 'No Folder'
)

const isMultiRoot = computed(() => workspaceStore.isMultiRoot)

// The folder the Picker currently targets (the active repo). Shown as a badge
// beside the workspace name so a multi-folder workspace makes clear which folder
// is active — the one the Preview/terminal/git operate on. For a worktree it's
// the owning folder; single-root hides it (it equals the workspace name).
const activeFolderName = computed<string | null>(() => {
  const ws = workspaceStore.workspace
  if (!ws) return null
  const ar = ws.activeRepo
  if (ar.kind === 'worktree') return workspaceStore.folderForPath(ar.path)?.name ?? null
  return ws.folders.find((f) => f.id === ar.folderId)?.name ?? null
})

// --- Workspace rename (in place, multi-root only) ---

const renamingWorkspace = ref(false)
const workspaceRenameText = ref('')

function startWorkspaceRename(): void {
  workspaceRenameText.value = workspaceStore.workspace?.name ?? ''
  renamingWorkspace.value = true
}

async function confirmWorkspaceRename(): Promise<void> {
  if (!renamingWorkspace.value) return
  const name = workspaceRenameText.value.trim()
  renamingWorkspace.value = false
  if (!name || name === workspaceStore.workspace?.name) return
  await workspaceStore.renameWorkspace(name)
}

// Detached HEAD reads as `HEAD` off git; show the short SHA instead. A non-git
// folder has no branch at all — the trigger then renders the name with no divider.
const detachedSha = ref<string | null>(null)
const branchLabel = computed<string | null>(() => {
  if (!branch.value) return null
  if (branch.value === 'HEAD') return detachedSha.value ?? 'detached'
  return branch.value
})

// --- Recent ---

const busy = ref(false)
const recentProjects = ref<RecentProject[]>([])
const recentWorkspaces = ref<RecentWorkspace[]>([])

async function refreshRecentProjects(): Promise<void> {
  const raw = await window.api.storeGet('recentProjects')
  const list = Array.isArray(raw) ? raw : []
  recentProjects.value = list
    .filter(
      (r): r is RecentProject => r && typeof r.path === 'string' && typeof r.name === 'string'
    )
    .filter((r) => r.path !== appStore.currentProject?.path)
    .slice(0, 10)
}

async function refreshRecentWorkspaces(): Promise<void> {
  const raw = await window.api.storeGet('recentWorkspaces')
  const list = Array.isArray(raw) ? raw : []
  recentWorkspaces.value = list
    .filter(
      (w): w is RecentWorkspace => w && typeof w.path === 'string' && typeof w.name === 'string'
    )
    .filter((w) => w.path !== workspaceStore.workspace?.filePath)
    .slice(0, 10)
}

function onOpenRecent(r: RecentProject): void {
  void openProjectPath({ path: r.path, name: r.name })
}

async function onOpenRecentWorkspace(w: RecentWorkspace): Promise<void> {
  busy.value = true
  try {
    const result = await appStore.openWorkspaceFile(w.path)
    if (!result.ok) {
      toast.add({
        title: 'Could not open workspace',
        description: 'None of its folders could be opened.',
        color: 'warning',
        icon: 'i-lucide-folder-x'
      })
      return
    }
    if (result.unavailable.length > 0) {
      toast.add({
        title: 'Some folders unavailable',
        description: `${result.unavailable.length} folder(s) are missing or open elsewhere.`,
        color: 'warning',
        icon: 'i-lucide-triangle-alert'
      })
    }
    isProjectPickerOpen.value = false
  } finally {
    busy.value = false
  }
}

async function openProjectPath(project: { path: string; name: string }): Promise<void> {
  busy.value = true
  try {
    const ok = await appStore.openProject(project)
    if (!ok) {
      toast.add({
        title: 'Already open',
        description: 'That project is open in another Kleron window.',
        color: 'warning',
        icon: 'i-lucide-lock'
      })
      return
    }
    isProjectPickerOpen.value = false
  } finally {
    busy.value = false
  }
}

// --- Open lifecycle ---

watch(isProjectPickerOpen, (open) => {
  if (open) {
    void refreshRecentProjects()
    void refreshRecentWorkspaces()
  } else {
    renamingWorkspace.value = false
  }
})

// Keep the detached-HEAD short SHA on the trigger current, live, without needing
// the popover open — the trigger must show it per spec.
watch(
  branch,
  (b) => {
    if (b !== 'HEAD') {
      detachedSha.value = null
      return
    }
    void window.api.gitHeadSha().then((sha) => {
      detachedSha.value = sha ? sha.slice(0, 7) : null
    })
  },
  { immediate: true }
)
</script>
