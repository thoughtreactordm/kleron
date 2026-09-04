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
          <!-- Folders -->
          <PickerSectionLabel>Folders</PickerSectionLabel>
          <div class="flex items-center gap-2 px-3 py-1.5 text-sm">
            <UIcon
              name="i-lucide-folder"
              class="size-4 shrink-0 text-primary"
            />
            <span class="truncate font-medium">{{ workspaceName }}</span>
            <template v-if="branchLabel">
              <span class="text-dimmed">·</span>
              <span class="truncate text-xs text-muted">{{ branchLabel }}</span>
              <span
                v-if="isDirty"
                class="text-warning text-xs"
                >●</span
              >
            </template>
          </div>

          <!-- Branches -->
          <template v-if="branchLabel !== null">
            <div class="mt-1 border-t border-default pt-1.5">
              <PickerSectionLabel>Branches</PickerSectionLabel>
              <div class="px-2 pb-1">
                <UInput
                  v-model="branchFilter"
                  icon="i-lucide-search"
                  placeholder="Filter branches…"
                  size="xs"
                  :ui="{ root: 'w-full' }"
                />
              </div>
              <div
                v-if="filteredBranches.length === 0"
                class="px-3 py-1 text-xs text-muted"
              >
                No branches match.
              </div>
              <button
                v-for="b in filteredBranches"
                :key="b"
                type="button"
                class="flex items-center gap-2 w-full px-3 py-1.5 text-sm text-left hover:bg-elevated cursor-pointer"
                :disabled="busy"
                @click="onSelectBranch(b)"
              >
                <UIcon
                  :name="b === branch ? 'i-lucide-check' : 'i-lucide-git-branch'"
                  class="size-4 shrink-0"
                  :class="b === branch ? 'text-primary' : 'text-muted'"
                />
                <span class="truncate">{{ b }}</span>
              </button>

              <!-- Inline create branch -->
              <div
                v-if="creatingBranch"
                class="flex items-center gap-2 px-3 py-1.5"
              >
                <UIcon
                  name="i-lucide-git-branch-plus"
                  class="size-4 shrink-0 text-muted"
                />
                <input
                  ref="createBranchInputRef"
                  v-model="newBranchName"
                  class="flex-1 min-w-0 bg-transparent outline-none border-b border-primary/50 text-sm"
                  placeholder="new-branch-name…"
                  @keydown.enter.prevent="confirmCreateBranch"
                  @keydown.escape.prevent="cancelCreateBranch"
                  @blur="cancelCreateBranch"
                />
              </div>
              <button
                v-else
                type="button"
                class="flex items-center gap-2 w-full px-3 py-1.5 text-sm text-left text-muted hover:bg-elevated hover:text-default cursor-pointer"
                @click="startCreateBranch"
              >
                <UIcon
                  name="i-lucide-plus"
                  class="size-4 shrink-0"
                />
                Create branch…
              </button>
              <p
                v-if="branchError"
                class="px-3 py-1 text-xs text-error"
              >
                {{ branchError }}
              </p>
            </div>

            <!-- Worktrees -->
            <div class="mt-1 border-t border-default pt-1.5">
              <PickerSectionLabel>Worktrees</PickerSectionLabel>
              <div
                v-if="worktrees.length === 0"
                class="px-3 py-1 text-xs text-muted"
              >
                No worktrees.
              </div>
              <button
                v-for="wt in worktrees"
                :key="wt.id"
                type="button"
                class="flex items-center gap-2 w-full px-3 py-1.5 text-sm text-left hover:bg-elevated cursor-pointer"
                :disabled="busy"
                @click="onSelectWorktree(wt)"
              >
                <UIcon
                  name="i-lucide-git-fork"
                  class="size-4 shrink-0 text-muted"
                />
                <span class="truncate">{{ wt.branch }}</span>
                <UBadge
                  v-if="cardLabelFor(wt.id)"
                  :label="cardLabelFor(wt.id)"
                  color="neutral"
                  variant="soft"
                  size="sm"
                  class="shrink-0"
                />
              </button>
              <UTooltip
                text="Named worktree creation lands in a later workspace update"
                :content="{ side: 'right' }"
              >
                <button
                  type="button"
                  disabled
                  class="flex items-center gap-2 w-full px-3 py-1.5 text-sm text-left text-dimmed cursor-not-allowed"
                >
                  <UIcon
                    name="i-lucide-plus"
                    class="size-4 shrink-0"
                  />
                  Create named worktree…
                </button>
              </UTooltip>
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

  <!-- Dirty checkout confirm -->
  <UModal
    v-model:open="showDirtyModal"
    title="Uncommitted Changes"
  >
    <template #body>
      <p class="text-sm text-muted">
        You have uncommitted changes. Switching branches may cause conflicts. Do you want to
        proceed?
      </p>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          @click="abortCheckout"
          >Abort</UButton
        >
        <UButton
          color="warning"
          :loading="busy"
          @click="proceedCheckout"
          >Continue</UButton
        >
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue'
import { basename } from 'path-browserify'
import { useAppStore } from '@renderer/stores/app'
import { useGitStore } from '@renderer/stores/git'
import { useWorktreesStore } from '@renderer/stores/worktrees'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useProjectPicker } from '@renderer/composables/useProjectPicker'
import PickerSectionLabel from './PickerSectionLabel.vue'
import type { RecentProject } from '@renderer/types'
import type { WorktreeInfo } from '@renderer/types/worktree'
import type { TaskWorktreeBinding } from '@shared/kanban'

const appStore = useAppStore()
const gitStore = useGitStore()
const worktreesStore = useWorktreesStore()
const kanbanStore = useKanbanStore()
const toast = useToast()
const { isProjectPickerOpen } = useProjectPicker()

const branch = computed(() => gitStore.branch)
const isDirty = computed(() => gitStore.isDirty)
const worktrees = computed<WorktreeInfo[]>(() => worktreesStore.activeWorktrees)

const workspaceName = computed(() => appStore.currentProject?.name ?? 'No Folder')

// Detached HEAD reads as `HEAD` off git; show the short SHA instead. A non-git
// folder has no branch at all — the trigger then renders the name with no divider.
const detachedSha = ref<string | null>(null)
const branchLabel = computed<string | null>(() => {
  if (!branch.value) return null
  if (branch.value === 'HEAD') return detachedSha.value ?? 'detached'
  return branch.value
})

// --- Branches ---

const branchFilter = ref('')
const localBranches = computed(() => gitStore.branches.local)
const filteredBranches = computed(() => {
  const q = branchFilter.value.trim().toLowerCase()
  const list = localBranches.value
  if (!q) return list
  return list.filter((b) => b.toLowerCase().includes(q))
})

const busy = ref(false)
const branchError = ref('')

const creatingBranch = ref(false)
const newBranchName = ref('')
const createBranchInputRef = ref<HTMLInputElement | null>(null)
let createBranchCancelled = false

function startCreateBranch(): void {
  creatingBranch.value = true
  newBranchName.value = ''
  branchError.value = ''
  createBranchCancelled = false
  nextTick(() => createBranchInputRef.value?.focus())
}

function cancelCreateBranch(): void {
  if (createBranchCancelled) return
  createBranchCancelled = true
  creatingBranch.value = false
  newBranchName.value = ''
}

async function confirmCreateBranch(): Promise<void> {
  const name = newBranchName.value.trim()
  if (!name) return
  if (/\s/.test(name)) {
    branchError.value = 'Branch name cannot contain spaces.'
    return
  }
  createBranchCancelled = true // suppress the blur handler that fires on unmount
  busy.value = true
  branchError.value = ''
  try {
    await window.api.gitCreateBranch(name, true)
    creatingBranch.value = false
    newBranchName.value = ''
    isProjectPickerOpen.value = false
  } catch (e) {
    branchError.value = e instanceof Error ? e.message : 'Failed to create branch.'
    createBranchCancelled = false
  } finally {
    busy.value = false
  }
}

// --- Checkout ---

const showDirtyModal = ref(false)
const pendingBranch = ref<string | null>(null)

function onSelectBranch(name: string): void {
  if (name === branch.value) {
    isProjectPickerOpen.value = false
    return
  }
  if (isDirty.value) {
    pendingBranch.value = name
    isProjectPickerOpen.value = false
    showDirtyModal.value = true
    return
  }
  void performCheckout(name)
}

function abortCheckout(): void {
  pendingBranch.value = null
  showDirtyModal.value = false
}

async function proceedCheckout(): Promise<void> {
  if (!pendingBranch.value) return
  await performCheckout(pendingBranch.value)
  showDirtyModal.value = false
}

async function performCheckout(name: string): Promise<void> {
  busy.value = true
  branchError.value = ''
  try {
    await window.api.gitCheckoutBranch(name)
    isProjectPickerOpen.value = false
  } catch (e) {
    toast.add({
      title: 'Checkout failed',
      description: e instanceof Error ? e.message : String(e),
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  } finally {
    busy.value = false
    pendingBranch.value = null
  }
}

// --- Worktrees ---

// Bound-card labels: join the worktree list against task bindings and resolve
// each bound card's workstream tag (falling back to a truncated title) from the
// kanban store. Loaded lazily when the picker opens.
const bindings = ref<TaskWorktreeBinding[]>([])

async function refreshBindings(): Promise<void> {
  try {
    bindings.value = await window.api.taskListBindings()
  } catch {
    bindings.value = []
  }
}

function cardLabelFor(worktreeId: string): string | undefined {
  const binding = bindings.value.find((b) => b.worktreeId === worktreeId)
  if (!binding) return undefined
  const card = kanbanStore.allCards.find((c) => c.taskId === binding.taskId)
  if (!card) return undefined
  return card.workstreamId ?? (card.title.length > 24 ? `${card.title.slice(0, 24)}…` : card.title)
}

async function onSelectWorktree(wt: WorktreeInfo): Promise<void> {
  if (wt.path === appStore.currentProject?.path) {
    isProjectPickerOpen.value = false
    return
  }
  await openProjectPath({ path: wt.path, name: basename(wt.path) })
}

// --- Recent ---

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
  if (!open) return
  branchFilter.value = ''
  creatingBranch.value = false
  branchError.value = ''
  void refreshRecentProjects()
  void refreshBindings()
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

let unsubBindings: (() => void) | null = null
onMounted(() => {
  unsubBindings = window.api.onTaskBindingsChanged(() => {
    if (isProjectPickerOpen.value) void refreshBindings()
  })
})
onUnmounted(() => {
  unsubBindings?.()
})
</script>
