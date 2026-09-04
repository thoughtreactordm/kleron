<template>
  <UPopover
    :open="isProjectPickerOpen"
    :content="{ align: 'start' }"
    @update:open="isProjectPickerOpen = $event"
  >
    <!-- Trigger: [◧] workspace │ ⑂ branch ● ▾ -->
    <button
      type="button"
      class="flex items-center gap-1.5 rounded px-2 py-1 text-xs text-muted hover:bg-elevated hover:text-default transition-colors cursor-pointer max-w-[320px]"
      aria-label="Project picker"
    >
      <UIcon
        name="i-lucide-columns-2"
        class="size-3.5 shrink-0 text-primary"
      />
      <span class="truncate font-medium text-default">{{ workspaceName }}</span>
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
          <!-- Folders — clicking one makes it the active repo, the way back from
               a selected worktree (WS19-13). -->
          <PickerSectionLabel>Folders</PickerSectionLabel>
          <button
            v-for="folder in folders"
            :key="folder.id"
            type="button"
            class="flex items-center gap-2 w-full px-3 py-1.5 text-sm text-left hover:bg-elevated cursor-pointer"
            :disabled="busy"
            @click="onSelectFolder(folder.id)"
          >
            <UIcon
              :name="isActiveFolder(folder.id) ? 'i-lucide-check' : 'i-lucide-folder'"
              class="size-4 shrink-0"
              :class="isActiveFolder(folder.id) ? 'text-primary' : 'text-muted'"
            />
            <span class="truncate font-medium">{{ folder.name }}</span>
            <template v-if="isActiveFolder(folder.id) && branchLabel">
              <span class="text-dimmed">·</span>
              <span class="truncate text-xs text-muted">{{ branchLabel }}</span>
              <span
                v-if="isDirty"
                class="text-warning text-xs"
                >●</span
              >
            </template>
          </button>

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

          <!-- Add folder (stub until WS19-16) -->
          <div class="mt-1 border-t border-default pt-1.5">
            <UTooltip
              text="Multi-folder workspaces land in a later update"
              :content="{ side: 'right' }"
            >
              <button
                type="button"
                disabled
                class="flex items-center gap-2 w-full px-3 py-1.5 text-sm text-left text-dimmed cursor-not-allowed"
              >
                <UIcon
                  name="i-lucide-folder-plus"
                  class="size-4 shrink-0"
                />
                Add Folder to Workspace…
              </button>
            </UTooltip>
          </div>

          <!-- Recent -->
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
import PickerBranchesSection from './picker/PickerBranchesSection.vue'
import PickerWorktreesSection from './picker/PickerWorktreesSection.vue'
import type { RecentProject } from '@renderer/types'

const appStore = useAppStore()
const gitStore = useGitStore()
const workspaceStore = useWorkspaceStore()
const toast = useToast()
const { isProjectPickerOpen } = useProjectPicker()

const branch = computed(() => gitStore.branch)
const isDirty = computed(() => gitStore.isDirty)

const folders = computed(() => workspaceStore.folders)
const workspaceName = computed(() => appStore.currentProject?.name ?? 'No Folder')

/** True when this folder is the active repo (i.e. no worktree is selected). */
function isActiveFolder(folderId: string): boolean {
  const ar = workspaceStore.activeRepo
  return ar?.kind === 'folder' && ar.folderId === folderId
}

async function onSelectFolder(folderId: string): Promise<void> {
  if (isActiveFolder(folderId)) {
    isProjectPickerOpen.value = false
    return
  }
  busy.value = true
  try {
    await workspaceStore.setActiveRepo({ kind: 'folder', folderId })
    isProjectPickerOpen.value = false
  } finally {
    busy.value = false
  }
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

function onOpenRecent(r: RecentProject): void {
  void openProjectPath({ path: r.path, name: r.name })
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
  if (open) void refreshRecentProjects()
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
