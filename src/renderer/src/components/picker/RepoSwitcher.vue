<template>
  <!-- Capture phase so Escape leaves a prompt before the popover sees it. -->
  <div
    ref="rootRef"
    @keydown.capture="onKeydown"
  >
    <UCommandPalette
      v-model:search-term="searchTerm"
      :groups="groups"
      :placeholder="prompt?.placeholder ?? placeholder"
      :loading="busy"
      preserve-group-order
      :fuse="{
        fuseOptions: {
          ignoreLocation: true,
          threshold: 0.2,
          keys: ['label', 'suffix', 'keywords']
        },
        resultLimit: 50,
        matchAllWhenSearchEmpty: true
      }"
      :ui="{
        root: 'min-h-0',
        input: '[&>input]:text-sm',
        viewport: 'max-h-96',
        item: 'py-1.5',
        footer: 'px-2 py-1.5'
      }"
    >
      <template #item-trailing="{ item: raw }">
        <span class="flex items-center gap-1.5 shrink-0">
          <span
            v-if="switcherItem(raw).dirty"
            class="text-warning text-xs"
            aria-label="Uncommitted changes"
            >●</span
          >
          <UBadge
            v-for="badge in switcherItem(raw).badges"
            :key="badge"
            :label="badge"
            color="neutral"
            variant="subtle"
            size="sm"
          />
          <!-- The span stops the click before the row selects the folder. -->
          <span
            v-if="switcherItem(raw).folder"
            class="flex"
            @click.stop
          >
            <UDropdownMenu
              :items="folderMenu(switcherItem(raw).folder!)"
              :modal="false"
              :content="{ align: 'end', onCloseAutoFocus: onMenuCloseAutoFocus }"
            >
              <UButton
                icon="i-lucide-ellipsis"
                size="xs"
                variant="ghost"
                color="neutral"
                square
                aria-label="Folder actions"
                class="opacity-0 group-hover:opacity-100 group-data-highlighted:opacity-100 data-[state=open]:opacity-100"
              />
            </UDropdownMenu>
          </span>
        </span>
      </template>

      <template #empty>
        <div class="flex flex-col items-center justify-center py-8 gap-1 text-muted">
          <UIcon
            name="i-lucide-search-x"
            class="size-5"
          />
          <span class="text-sm">Nothing matches</span>
        </div>
      </template>

      <template #footer>
        <div class="flex items-center gap-3 px-1 type-micro text-dimmed leading-none">
          <template v-if="prompt">
            <span class="flex items-center gap-1">
              <UKbd value="enter" />
              <span>confirm</span>
            </span>
            <span class="flex items-center gap-1">
              <UKbd value="escape" />
              <span>cancel</span>
            </span>
          </template>
          <template v-else>
            <span v-if="hiddenCount > 0">{{ hiddenCount }} more · type to search</span>
            <span class="flex items-center gap-1">
              <UKbd value="arrowup" />
              <UKbd value="arrowdown" />
              <span>navigate</span>
            </span>
            <span class="flex items-center gap-1">
              <UKbd value="enter" />
              <span>switch</span>
            </span>
          </template>
        </div>
      </template>
    </UCommandPalette>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { useIpcListener } from '@renderer/composables/useIpcListener'
import type { CommandPaletteGroup, CommandPaletteItem, DropdownMenuItem } from '@nuxt/ui'
import { useAppStore } from '@renderer/stores/app'
import { useGitStore } from '@renderer/stores/git'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useWorktreesStore } from '@renderer/stores/worktrees'
import {
  openWorkspaceAt,
  workspacesEnabled
} from '@renderer/composables/commands/useWorkspaceCommands'
import { notifyError } from '@renderer/utils/notifyError'
import { notifyClaimRefused } from '@renderer/utils/notifyClaimRefused'
import { samePath } from '@renderer/utils/samePath'
import DirtyCheckoutDialog from './DirtyCheckoutDialog.vue'
import { useSpaceRegistry } from '@renderer/composables/useSpacesStrip'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { diagEvent } from '@renderer/diagnostics/install'
import { localSpaces, type LocalSpace } from '@shared/spaces'
import type { WorktreeInfo } from '@renderer/types/worktree'
import type { TaskWorktreeBinding } from '@shared/kanban'
import type { WorkspaceFolder } from '@shared/workspace'

/**
 * Searchable folder / branch / worktree switcher behind the top-bar Project
 * Picker and the Git panel's mini-picker, in the add-panel popover's
 * UCommandPalette shape. An empty query shows a short list per group (current
 * first, then the most recently committed branches); search reaches every
 * entry. Renames and branch creation reuse the palette input as a one-line
 * prompt. Mounted only while the host popover is open, so mount = open. Emits
 * `close` once an action lands.
 */
const props = defineProps<{
  /** Folders, recents and workspace actions. Off for the Git panel mini-picker. */
  workspace?: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
}>()

const appStore = useAppStore()
const gitStore = useGitStore()
const kanbanStore = useKanbanStore()
const workspaceStore = useWorkspaceStore()
const worktreesStore = useWorktreesStore()
const toast = useToast()
const overlay = useOverlay()

interface SwitcherItem extends CommandPaletteItem {
  id: string
  keywords?: string
  badges?: string[]
  dirty?: boolean
  /** Folder rows carry the rename / PM root / remove menu. */
  folder?: WorkspaceFolder
}

/** Slot items come back as the base palette item type. */
const switcherItem = (item: CommandPaletteItem): SwitcherItem => item as SwitcherItem

/** Rows shown per group on an empty query; search reaches every entry. */
const BRANCH_LIMIT = 6
const WORKTREE_LIMIT = 4
const RECENT_LIMIT = 3

/** Leading-icon tint for the current folder / branch / worktree. */
const PRIMARY_ICON = { itemLeadingIcon: 'text-primary' }

const rootRef = ref<HTMLElement | null>(null)
const searchTerm = ref('')
const searching = computed(() => searchTerm.value.trim().length > 0)
const busy = ref(false)

const placeholder = computed(() =>
  props.workspace ? 'Switch folder, branch or worktree…' : 'Switch branch or worktree…'
)

function focusInput(): void {
  rootRef.value?.querySelector('input')?.focus()
}

/** Guards every action so a double click can't race a switch in flight. */
async function run(task: () => Promise<unknown>): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    await task()
  } catch (error) {
    notifyError({
      title: "Couldn't complete action",
      error
    })
  } finally {
    busy.value = false
  }
}

// ── Prompt (palette input as a one-line text field) ──────────────────────────

interface Prompt {
  /** Row label prefix, e.g. `Rename to` → `Rename to “foo”`. */
  verb: string
  placeholder: string
  icon: string
  validate?: (value: string) => string | null
  /** Resolves true once done; false keeps the prompt open. */
  confirm: (value: string) => Promise<boolean>
}

const prompt = ref<Prompt | null>(null)

function startPrompt(next: Prompt, initial = ''): void {
  prompt.value = next
  searchTerm.value = initial
  void nextTick(focusInput)
}

function cancelPrompt(): void {
  prompt.value = null
  searchTerm.value = ''
}

const promptGroup = computed<CommandPaletteGroup | null>(() => {
  const p = prompt.value
  if (!p) return null
  const value = searchTerm.value.trim()
  const problem = value ? (p.validate?.(value) ?? null) : null
  return {
    id: 'prompt',
    ignoreFilter: true,
    items: [
      {
        id: 'prompt',
        label: value ? `${p.verb} “${value}”` : p.placeholder,
        icon: p.icon,
        description: problem ?? undefined,
        disabled: !value || !!problem,
        ui: problem ? { itemDescription: 'text-error' } : undefined,
        onSelect: () =>
          void run(async () => {
            if (await p.confirm(value)) cancelPrompt()
          })
      }
    ]
  }
})

function onKeydown(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || !prompt.value) return
  e.preventDefault()
  e.stopPropagation()
  cancelPrompt()
}

// A folder menu closing hands focus back to the palette input, not the kebab,
// so keyboard navigation and any prompt it opened keep working.
function onMenuCloseAutoFocus(e: Event): void {
  e.preventDefault()
  focusInput()
}

// ── Folders ──────────────────────────────────────────────────────────────────

// With multi-folder workspaces off (WS24-10), a single folder needs no Folders
// group, except on a worktree, where its row is the way back to the folder.
const showFolders = computed(
  () =>
    !!props.workspace &&
    (workspacesEnabled() ||
      workspaceStore.isMultiRoot ||
      workspaceStore.activeRepo?.kind === 'worktree')
)
const allowMultiFolder = computed(() => workspacesEnabled())

// Per-folder branch + dirty, keyed by absolute path. Git itself stays pinned to
// the active repo (WS19-12); git:branchesForRoots is the cheap per-root read.
const gitByPath = ref<Record<string, { branch: string | null; dirty: boolean }>>({})

let folderGitSeq = 0

async function refreshFolderGit(): Promise<void> {
  const seq = ++folderGitSeq
  const paths = workspaceStore.folders.filter((f) => f.available).map((f) => f.path)
  if (paths.length === 0) {
    gitByPath.value = {}
    return
  }
  try {
    const result = await window.api.gitBranchesForRoots(paths)
    if (seq !== folderGitSeq) return
    gitByPath.value = result
  } catch {
    // Transient git failure — keep the last known labels rather than blanking.
  }
}

function isActiveFolder(folderId: string): boolean {
  const ar = workspaceStore.activeRepo
  return ar?.kind === 'folder' && ar.folderId === folderId
}

function selectFolder(folder: WorkspaceFolder): Promise<void> {
  return run(async () => {
    if (!isActiveFolder(folder.id)) {
      await workspaceStore.setActiveRepo({ kind: 'folder', folderId: folder.id })
    }
    emit('close')
  })
}

const folderItems = computed<SwitcherItem[]>(() => {
  if (!showFolders.value) return []
  return workspaceStore.folders.map((folder) => {
    const active = isActiveFolder(folder.id)
    const git = gitByPath.value[folder.path]
    const badges: string[] = []
    if (folder.id === workspaceStore.pmRootId) badges.push('PM')
    if (!folder.available) badges.push('Unavailable')
    return {
      id: `folder:${folder.id}`,
      label: folder.name,
      suffix: git?.branch ?? undefined,
      icon: active ? 'i-lucide-check' : 'i-lucide-folder',
      ui: active ? PRIMARY_ICON : undefined,
      disabled: !folder.available,
      dirty: git?.dirty,
      badges,
      folder,
      onSelect: () => void selectFolder(folder)
    }
  })
})

function renameFolder(folder: WorkspaceFolder): void {
  startPrompt(
    {
      verb: 'Rename to',
      placeholder: 'Folder name…',
      icon: 'i-lucide-pencil',
      confirm: async (name) => {
        if (name !== folder.name) await workspaceStore.renameFolder(folder.id, name)
        return true
      }
    },
    folder.name
  )
}

function setPmRoot(folder: WorkspaceFolder): Promise<void> {
  return run(async () => {
    const result = await workspaceStore.setPmRoot(folder.id)
    if (!result.ok) {
      notifyError({
        title: `Couldn't set ${folder.name} as PM root`,
        description: 'Make sure the folder is available and try again.'
      })
      return
    }
    toast.add({
      title: `${folder.name} is now the PM root`,
      description: 'Board, wiki and chat re-pointed to this folder.',
      color: 'success',
      icon: 'i-lucide-folder-git-2'
    })
  })
}

function removeFolder(folder: WorkspaceFolder): Promise<void> {
  return run(async () => {
    const result = await workspaceStore.removeFolder(folder.id)
    if (!result.ok) {
      if (result.reason === 'pm-root') {
        toast.add({
          title: 'Cannot remove the PM root',
          description: 'Set another folder as the PM root first.',
          color: 'warning',
          icon: 'i-lucide-shield-alert'
        })
      } else {
        notifyError({
          title: `Couldn't remove ${folder.name}`,
          description: 'Make sure the folder can be removed from this workspace and try again.'
        })
      }
    }
  })
}

function folderMenu(folder: WorkspaceFolder): DropdownMenuItem[][] {
  const isPmRoot = folder.id === workspaceStore.pmRootId
  return [
    [
      { label: 'Rename', icon: 'i-lucide-pencil', onSelect: () => renameFolder(folder) },
      {
        label: 'Set as PM Root',
        icon: 'i-lucide-folder-git-2',
        // Never re-point the PM root at a folder another window holds — main
        // would stand up the board/wiki/chat watchers on a contested root.
        disabled: isPmRoot || !folder.available,
        onSelect: () => void setPmRoot(folder)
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
              onSelect: () => void removeFolder(folder)
            }
          ]
        ]
      : [])
  ]
}

const ADD_REJECTIONS: Record<string, string | undefined> = {
  duplicate: 'That folder is already in the workspace.',
  nested: 'That folder overlaps a folder already in the workspace.',
  claimed: 'That folder is open in another Kleron window.'
}

function addFolder(): Promise<void> {
  return run(async () => {
    const folderPath = await window.api.openFolder()
    if (!folderPath) return
    const result = await workspaceStore.addFolder(folderPath)
    if (!result.ok) {
      toast.add({
        title: 'Could not add folder',
        description:
          ADD_REJECTIONS[result.reason] ??
          'Could not add that folder to the workspace. Try another folder.',
        color: 'warning',
        icon: 'i-lucide-folder-x'
      })
      return
    }
    await refreshFolderGit()
  })
}

// ── Branches ─────────────────────────────────────────────────────────────────

// The Project Picker hides git for a non-git folder; the Git panel only mounts
// its mini-picker on a repo.
const showBranches = computed(() => !props.workspace || !!gitStore.branch)

const localBranches = computed(() => gitStore.branches.local)

const branchItems = computed<SwitcherItem[]>(() => {
  if (!showBranches.value) return []
  const current = gitStore.branch
  // Current first, then git:branches' most-recent-commit order.
  const ordered =
    current && localBranches.value.includes(current)
      ? [current, ...localBranches.value.filter((b) => b !== current)]
      : localBranches.value
  const held = gitStore.branches.heldByWorktree
  return (searching.value ? ordered : ordered.slice(0, BRANCH_LIMIT)).map((name) => {
    const heldAt = held[name]
    if (heldAt) return heldBranchItem(name, heldAt)
    return {
      id: `branch:${name}`,
      label: name,
      icon: name === current ? 'i-lucide-check' : 'i-lucide-git-branch',
      ui: name === current ? PRIMARY_ICON : undefined,
      onSelect: () => void selectBranch(name)
    }
  })
})

/**
 * Git refuses to check out a branch another worktree holds, so its row never
 * starts a checkout. It opens that worktree when a workspace folder owns it,
 * and is disabled otherwise.
 */
function heldBranchItem(name: string, path: string): SwitcherItem {
  const canOpen = !!workspaceStore.folderForPath(path)
  return {
    id: `branch:${name}`,
    label: name,
    icon: 'i-lucide-git-fork',
    description: canOpen ? `Open its worktree at ${path}` : `Checked out in worktree at ${path}`,
    badges: ['In worktree'],
    keywords: path,
    disabled: !canOpen,
    onSelect: () => void selectWorktree({ path, branch: name })
  }
}

function validateBranchName(name: string): string | null {
  if (/\s/.test(name)) return 'Branch names cannot contain spaces.'
  if (localBranches.value.includes(name)) return 'A branch with that name already exists.'
  return null
}

/** A query that names no existing branch offers to create it. */
const createFromSearch = computed<SwitcherItem[]>(() => {
  const name = searchTerm.value.trim()
  if (!showBranches.value || prompt.value || !name || localBranches.value.includes(name)) return []
  const problem = validateBranchName(name)
  return [
    {
      id: 'branch:create',
      label: `Create branch “${name}”`,
      icon: 'i-lucide-git-branch-plus',
      description: problem ?? undefined,
      disabled: !!problem,
      ui: problem ? { itemDescription: 'text-error' } : undefined,
      onSelect: () => void run(() => createBranch(name))
    }
  ]
})

async function createBranch(name: string): Promise<boolean> {
  try {
    await window.api.gitCreateBranch(name, true)
    emit('close')
    return true
  } catch (error) {
    notifyError({ title: `Couldn't create branch ${name}`, error })
    return false
  }
}

const CHECKOUT_CONFIRM_TAG = 'git:checkout-confirm'

function selectBranch(name: string): Promise<void> {
  return run(async () => {
    if (name === gitStore.branch) {
      emit('close')
      return
    }
    if (gitStore.isDirty && useSettingsStore().get('general.confirmBeforeCheckout')) {
      // Closing the host popover unmounts this palette, so the confirm runs as
      // an app-level overlay and the checkout continues from this closure.
      emit('close')
      // QA reads the dirty-checkout outcome from diagnostics.jsonl (WS26-6).
      const confirmData = { branch: name, spaceId: shownSpaceId.value }
      diagEvent(CHECKOUT_CONFIRM_TAG, 'shown', confirmData)
      const proceed = await overlay
        .create(DirtyCheckoutDialog, { destroyOnClose: true, props: { branchName: name } })
        .open()
      diagEvent(CHECKOUT_CONFIRM_TAG, proceed ? 'continue' : 'abort', confirmData)
      if (proceed && !(await checkout(name))) {
        diagEvent(CHECKOUT_CONFIRM_TAG, 'checkout failed', confirmData, 'warn')
      }
      return
    }
    if (await checkout(name)) emit('close')
  })
}

async function checkout(name: string): Promise<boolean> {
  try {
    await window.api.gitCheckoutBranch(name)
    return true
  } catch (error) {
    notifyError({ title: `Couldn't check out ${name}`, error })
    return false
  }
}

// ── Worktrees ────────────────────────────────────────────────────────────────

// Bound-card labels: join the worktree list against task bindings and resolve
// each bound card's workstream tag (falling back to a truncated title).
const bindings = ref<TaskWorktreeBinding[]>([])

let bindingsSeq = 0

async function refreshBindings(): Promise<void> {
  const seq = ++bindingsSeq
  try {
    const result = await window.api.taskListBindings()
    if (seq !== bindingsSeq) return
    bindings.value = result
  } catch (err) {
    if (seq !== bindingsSeq) return
    console.warn('[task-bindings] could not list task worktree bindings', err)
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

const worktreeItems = computed<SwitcherItem[]>(() => {
  if (!showBranches.value) return []
  const all = worktreesStore.activeWorktrees
  return (searching.value ? all : all.slice(0, WORKTREE_LIMIT)).map((wt) => {
    const active = samePath(wt.path, workspaceStore.activeRepoPath)
    const card = cardLabelFor(wt.id)
    return {
      id: `worktree:${wt.id}`,
      label: wt.branch,
      icon: 'i-lucide-git-fork',
      ui: active ? PRIMARY_ICON : undefined,
      badges: card ? [card] : [],
      keywords: card,
      onSelect: () => void selectWorktree(wt)
    }
  })
})

// Selecting a worktree makes it the active repo in place (WS19-13): it is never
// added to `folders`, so the owning folder's row reverts it in one click.
function selectWorktree(wt: Pick<WorktreeInfo, 'path' | 'branch'>): Promise<void> {
  return run(async () => {
    if (samePath(wt.path, workspaceStore.activeRepoPath)) {
      emit('close')
      return
    }
    const owner = workspaceStore.folderForPath(wt.path)
    if (!owner) {
      toast.add({
        title: 'Cannot switch',
        description: 'That worktree does not belong to any folder in this workspace.',
        color: 'warning',
        icon: 'i-lucide-folder-x'
      })
      return
    }
    await workspaceStore.setActiveRepo({
      kind: 'worktree',
      folderId: owner.id,
      path: wt.path,
      branch: wt.branch
    })
    emit('close')
  })
}

// ── Recent ───────────────────────────────────────────────────────────────────

// The space registry (WS35-1), minus what is open now.
const spaceRegistry = useSpaceRegistry()
const recentProjects = computed(() =>
  localSpaces(spaceRegistry.entries.value, 'project').filter(
    (r) => !samePath(r.path, appStore.currentProject?.path)
  )
)
const recentWorkspaces = computed(() =>
  workspacesEnabled()
    ? localSpaces(spaceRegistry.entries.value, 'workspace').filter(
        (w) => !samePath(w.path, workspaceStore.workspace?.filePath)
      )
    : []
)

function openRecentProject(r: LocalSpace): Promise<void> {
  return run(async () => {
    const opened = await appStore.openProject({ path: r.path, name: r.name })
    if (!opened.ok) {
      notifyClaimRefused(r.name, opened.holder)
      return
    }
    emit('close')
  })
}

function openRecentWorkspace(w: LocalSpace): Promise<void> {
  return run(async () => {
    if (await openWorkspaceAt(w.path)) emit('close')
  })
}

function limitRecent<T>(list: T[]): T[] {
  return searching.value ? list : list.slice(0, RECENT_LIMIT)
}

function shortenPath(p: string): string {
  const parts = p.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts.length <= 3 ? p : `…/${parts.slice(-3).join('/')}`
}

const recentWorkspaceItems = computed<SwitcherItem[]>(() =>
  props.workspace
    ? limitRecent(recentWorkspaces.value).map((w) => ({
        id: `recent-workspace:${w.path}`,
        label: w.name,
        description: shortenPath(w.path),
        icon: 'i-lucide-columns-2',
        ui: PRIMARY_ICON,
        onSelect: () => void openRecentWorkspace(w)
      }))
    : []
)

const recentProjectItems = computed<SwitcherItem[]>(() =>
  props.workspace
    ? limitRecent(recentProjects.value).map((r) => ({
        id: `recent:${r.path}`,
        label: r.name,
        description: shortenPath(r.path),
        icon: 'i-lucide-history',
        onSelect: () => void openRecentProject(r)
      }))
    : []
)

// ── Actions ──────────────────────────────────────────────────────────────────

const actionItems = computed<SwitcherItem[]>(() => {
  const items: SwitcherItem[] = []
  if (showBranches.value) {
    items.push({
      id: 'action:create-branch',
      label: 'Create branch…',
      icon: 'i-lucide-git-branch-plus',
      onSelect: () =>
        startPrompt({
          verb: 'Create branch',
          placeholder: 'New branch name…',
          icon: 'i-lucide-git-branch-plus',
          validate: validateBranchName,
          confirm: createBranch
        })
    })
  }
  if (props.workspace && workspaceStore.isMultiRoot) {
    items.push({
      id: 'action:rename-workspace',
      label: 'Rename workspace…',
      icon: 'i-lucide-pencil',
      onSelect: () =>
        startPrompt(
          {
            verb: 'Rename to',
            placeholder: 'Workspace name…',
            icon: 'i-lucide-pencil',
            confirm: async (name) => {
              if (name !== workspaceStore.workspace?.name) {
                await workspaceStore.renameWorkspace(name)
              }
              return true
            }
          },
          workspaceStore.workspace?.name ?? ''
        )
    })
  }
  if (props.workspace && allowMultiFolder.value) {
    items.push({
      id: 'action:add-folder',
      label: 'Add folder to workspace…',
      icon: 'i-lucide-folder-plus',
      onSelect: () => void addFolder()
    })
  }
  return items
})

// ── Groups ───────────────────────────────────────────────────────────────────

/** Rows an empty query trims away; the footer says search reaches them. */
const hiddenCount = computed(() => {
  if (searching.value) return 0
  const over = (total: number, limit: number): number => Math.max(0, total - limit)
  let hidden = 0
  if (showBranches.value) {
    hidden += over(localBranches.value.length, BRANCH_LIMIT)
    hidden += over(worktreesStore.activeWorktrees.length, WORKTREE_LIMIT)
  }
  if (props.workspace) {
    hidden += over(recentWorkspaces.value.length, RECENT_LIMIT)
    hidden += over(recentProjects.value.length, RECENT_LIMIT)
  }
  return hidden
})

const groups = computed<CommandPaletteGroup[]>(() => {
  if (promptGroup.value) return [promptGroup.value]
  return [
    { id: 'folders', label: 'Folders', items: folderItems.value },
    { id: 'branches', label: 'Branches', items: branchItems.value },
    { id: 'create', ignoreFilter: true, items: createFromSearch.value },
    { id: 'worktrees', label: 'Worktrees', items: worktreeItems.value },
    { id: 'recent-workspaces', label: 'Recent Workspaces', items: recentWorkspaceItems.value },
    { id: 'recent', label: 'Recent', items: recentProjectItems.value },
    { id: 'actions', label: 'Actions', items: actionItems.value }
  ].filter((group) => group.items.length > 0)
})

// ── Lifecycle ────────────────────────────────────────────────────────────────

useIpcListener(window.api.onTaskBindingsChanged, () => void refreshBindings())

onMounted(() => {
  if (props.workspace) void refreshFolderGit()
  void refreshBindings()
})
</script>
