<template>
  <div>
    <PickerSectionLabel>Folders</PickerSectionLabel>

    <!-- One row per workspace folder. The row body selects the folder as the
         active repo (WS19-13); the kebab opens per-folder management. -->
    <div
      v-for="folder in folders"
      :key="folder.id"
      class="group flex items-center gap-2 w-full px-3 py-1.5 text-sm hover:bg-elevated"
      :class="{ 'opacity-60': !folder.available }"
    >
      <!-- Rename in place -->
      <UInput
        v-if="renamingId === folder.id"
        v-model="renameText"
        size="xs"
        autofocus
        class="flex-1"
        @keydown.enter="confirmRename(folder.id)"
        @keydown.esc="cancelRename"
        @blur="confirmRename(folder.id)"
      />

      <button
        v-else
        type="button"
        class="flex items-center gap-2 flex-1 min-w-0 text-left cursor-pointer disabled:cursor-not-allowed"
        :disabled="busy || !folder.available"
        @click="onSelectFolder(folder)"
      >
        <UIcon
          :name="isActiveFolder(folder.id) ? 'i-lucide-check' : 'i-lucide-folder'"
          class="size-4 shrink-0"
          :class="isActiveFolder(folder.id) ? 'text-primary' : 'text-muted'"
        />
        <span class="truncate font-medium">{{ folder.name }}</span>
        <span
          v-if="folder.id === pmRootId"
          class="shrink-0 text-[10px] uppercase tracking-wide text-dimmed"
          >PM</span
        >
        <template v-if="branchFor(folder)">
          <span class="text-dimmed">·</span>
          <span class="truncate text-xs text-muted">{{ branchFor(folder) }}</span>
        </template>
        <span
          v-if="dirtyFor(folder)"
          class="text-warning text-xs shrink-0"
          aria-label="Uncommitted changes"
          >●</span
        >
      </button>

      <UBadge
        v-if="!folder.available"
        label="Unavailable"
        color="neutral"
        variant="soft"
        size="sm"
        class="shrink-0"
      />

      <UDropdownMenu
        :items="menuItemsFor(folder)"
        :modal="false"
        :content="{ align: 'end' }"
      >
        <button
          type="button"
          class="shrink-0 rounded p-0.5 text-muted opacity-0 group-hover:opacity-100 hover:bg-accented hover:text-default cursor-pointer"
          aria-label="Folder actions"
          @click.stop
        >
          <UIcon
            name="i-lucide-ellipsis"
            class="size-4"
          />
        </button>
      </UDropdownMenu>
    </div>

    <!-- Add folder — hidden while multi-folder workspaces are off (WS24-10) -->
    <button
      v-if="allowMultiFolder"
      type="button"
      class="flex items-center gap-2 w-full px-3 py-1.5 text-sm text-left hover:bg-elevated cursor-pointer disabled:cursor-not-allowed disabled:text-dimmed"
      :disabled="busy"
      @click="onAddFolder"
    >
      <UIcon
        name="i-lucide-folder-plus"
        class="size-4 shrink-0"
      />
      Add Folder to Workspace…
    </button>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { workspacesEnabled } from '@renderer/composables/useWorkspaceCommands'
import PickerSectionLabel from '../PickerSectionLabel.vue'
import type { WorkspaceFolder } from '@shared/workspace'

/**
 * The workspace's Folders list in the Project Picker (WS19-16). Each row shows
 * the folder name, its branch + dirty dot, and an unavailable badge when another
 * window holds the claim. The row body selects the folder as the active repo;
 * the kebab menu renames, re-points the PM root, or removes the folder (refused
 * for the PM root). `Add Folder to Workspace…` opens a folder dialog and surfaces
 * the duplicate / nested / claimed rejections. Emits `close` to dismiss the host
 * popover after a switch.
 */
const props = defineProps<{
  /** Host popover open state; a fresh open refreshes per-folder git info. */
  active?: boolean
}>()

// With `workspaces.enabled` off (WS24-10) the rows stay (they are the way back
// from a worktree, and an already-open multi-root keeps working), but adding and
// removing folders is hidden.
const allowMultiFolder = computed(() => workspacesEnabled())

const emit = defineEmits<{
  (e: 'close'): void
}>()

const workspaceStore = useWorkspaceStore()
const toast = useToast()

const folders = computed<WorkspaceFolder[]>(() => workspaceStore.folders)
const pmRootId = computed(() => workspaceStore.pmRootId)

const busy = ref(false)

// Per-folder branch + dirty, keyed by absolute path. Fetched cheaply on open via
// git:branchesForRoots — git itself stays pinned to the active repo (WS19-12).
const gitByPath = ref<Record<string, { branch: string | null; dirty: boolean }>>({})

function isActiveFolder(folderId: string): boolean {
  const ar = workspaceStore.activeRepo
  return ar?.kind === 'folder' && ar.folderId === folderId
}

function branchFor(folder: WorkspaceFolder): string | null {
  return gitByPath.value[folder.path]?.branch ?? null
}

function dirtyFor(folder: WorkspaceFolder): boolean {
  return gitByPath.value[folder.path]?.dirty ?? false
}

async function refreshGitInfo(): Promise<void> {
  const paths = folders.value.filter((f) => f.available).map((f) => f.path)
  if (paths.length === 0) {
    gitByPath.value = {}
    return
  }
  try {
    gitByPath.value = await window.api.gitBranchesForRoots(paths)
  } catch {
    // Transient git failure — keep the last known labels rather than blanking.
  }
}

async function onSelectFolder(folder: WorkspaceFolder): Promise<void> {
  if (isActiveFolder(folder.id)) {
    emit('close')
    return
  }
  busy.value = true
  try {
    await workspaceStore.setActiveRepo({ kind: 'folder', folderId: folder.id })
    emit('close')
  } finally {
    busy.value = false
  }
}

// ── Rename (in place) ────────────────────────────────────────────────────────

const renamingId = ref<string | null>(null)
const renameText = ref('')

function startRename(folder: WorkspaceFolder): void {
  renamingId.value = folder.id
  renameText.value = folder.name
}

function cancelRename(): void {
  renamingId.value = null
  renameText.value = ''
}

async function confirmRename(folderId: string): Promise<void> {
  if (renamingId.value !== folderId) return
  const name = renameText.value.trim()
  const current = folders.value.find((f) => f.id === folderId)
  renamingId.value = null
  if (!name || name === current?.name) return
  await workspaceStore.renameFolder(folderId, name)
}

// ── Set as PM Root ───────────────────────────────────────────────────────────

async function onSetPmRoot(folder: WorkspaceFolder): Promise<void> {
  if (folder.id === pmRootId.value) return
  busy.value = true
  try {
    const result = await workspaceStore.setPmRoot(folder.id)
    if (result.ok) {
      toast.add({
        title: `${folder.name} is now the PM root`,
        description: 'Board, wiki and chat re-pointed to this folder.',
        color: 'success',
        icon: 'i-lucide-folder-git-2'
      })
    }
  } finally {
    busy.value = false
  }
}

// ── Remove ───────────────────────────────────────────────────────────────────

async function onRemoveFolder(folder: WorkspaceFolder): Promise<void> {
  const result = await workspaceStore.removeFolder(folder.id)
  if (!result.ok && result.reason === 'pm-root') {
    toast.add({
      title: 'Cannot remove the PM root',
      description: 'Set another folder as the PM root first.',
      color: 'warning',
      icon: 'i-lucide-shield-alert'
    })
  }
}

function menuItemsFor(folder: WorkspaceFolder): DropdownMenuItem[][] {
  const isPmRoot = folder.id === pmRootId.value
  return [
    [
      {
        label: 'Rename',
        icon: 'i-lucide-pencil',
        onSelect: () => void nextTick(() => startRename(folder))
      },
      {
        label: 'Set as PM Root',
        icon: 'i-lucide-folder-git-2',
        // Never re-point the PM root at a folder another window holds — main
        // would stand up the board/wiki/chat watchers on a contested root.
        disabled: isPmRoot || !folder.available,
        onSelect: () => void onSetPmRoot(folder)
      }
    ],
    ...(allowMultiFolder.value
      ? [
          [
            {
              label: 'Remove from Workspace',
              icon: 'i-lucide-trash-2',
              color: 'error' as const,
              disabled: isPmRoot,
              onSelect: () => void onRemoveFolder(folder)
            }
          ]
        ]
      : [])
  ]
}

// ── Add folder ───────────────────────────────────────────────────────────────

const ADD_REJECTIONS: Record<'duplicate' | 'nested' | 'claimed', string> = {
  duplicate: 'That folder is already in the workspace.',
  nested: 'That folder overlaps a folder already in the workspace.',
  claimed: 'That folder is open in another Kleron window.'
}

async function onAddFolder(): Promise<void> {
  const folderPath = await window.api.openFolder()
  if (!folderPath) return
  busy.value = true
  try {
    const result = await workspaceStore.addFolder(folderPath)
    if (!result.ok) {
      toast.add({
        title: 'Could not add folder',
        description: ADD_REJECTIONS[result.reason],
        color: 'warning',
        icon: 'i-lucide-folder-x'
      })
      return
    }
    await refreshGitInfo()
  } finally {
    busy.value = false
  }
}

// Refresh per-folder git info on each fresh open and whenever the folder set
// changes while open (add/remove/rename).
watch(
  () => props.active,
  (open) => {
    if (open) void refreshGitInfo()
    else cancelRename()
  },
  { immediate: true }
)
watch(
  () => folders.value.map((f) => f.path).join('\n'),
  () => {
    if (props.active) void refreshGitInfo()
  }
)
</script>
