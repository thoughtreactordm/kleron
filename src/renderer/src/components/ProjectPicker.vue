<template>
  <UPopover
    :open="isProjectPickerOpen"
    :content="{ align: 'center', sideOffset: 6 }"
    :ui="{ content: 'w-[min(24rem,calc(100vw-2rem))] p-0 overflow-hidden' }"
    @update:open="isProjectPickerOpen = $event"
  >
    <!-- Trigger: [◧] workspace [folder] │ ⑂ branch ● ▾ -->
    <UTooltip
      :text="tooltipText"
      :disabled="isProjectPickerOpen"
    >
      <UButton
        variant="outline"
        color="neutral"
        size="md"
        class="group h-8 w-[min(24rem,42vw)] gap-2 rounded-lg px-2.5 py-0 text-default cursor-pointer"
        :class="
          isProjectPickerOpen
            ? 'bg-elevated dark:bg-accented/75 ring-primary/45'
            : 'bg-default dark:bg-elevated hover:bg-elevated dark:hover:bg-accented/75'
        "
        :aria-label="triggerLabel"
      >
        <div class="relative flex h-full min-w-0 flex-1 items-center overflow-hidden">
          <Transition
            enter-active-class="transition-[opacity,translate] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
            enter-from-class="translate-y-full opacity-0 motion-reduce:translate-y-0 motion-reduce:opacity-100"
            enter-to-class="translate-y-0 opacity-100"
            leave-active-class="pointer-events-none absolute inset-0 transition-[opacity,translate] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
            leave-from-class="translate-y-0 opacity-100"
            leave-to-class="-translate-y-full opacity-0 motion-reduce:translate-y-0 motion-reduce:opacity-100"
          >
            <div
              :key="displayed.key"
              class="flex h-full w-full min-w-0 items-center justify-center gap-2"
            >
              <span
                class="flex size-5 shrink-0 items-center justify-center rounded-md bg-primary/15 text-primary ring-1 ring-inset ring-primary/25 transition-colors group-hover:bg-primary/20"
                aria-hidden="true"
              >
                <UIcon
                  name="i-tabler-columns-2"
                  class="size-3.5"
                />
              </span>
              <span class="type-item-title min-w-0 truncate text-highlighted">{{
                displayed.workspaceName
              }}</span>
              <UBadge
                v-if="
                  displayed.activeFolderName &&
                  displayed.activeFolderName !== displayed.workspaceName
                "
                :label="displayed.activeFolderName"
                color="secondary"
                variant="subtle"
                size="md"
                class="shrink-0 max-w-[120px] py-0.5"
              />
              <template v-if="displayed.branchLabel">
                <span
                  class="h-3.5 shrink-0 border-l border-accented"
                  aria-hidden="true"
                />
                <span
                  class="flex min-w-0 items-center gap-1.5 text-toned transition-colors group-hover:text-default"
                >
                  <UIcon
                    name="i-tabler-git-branch"
                    class="size-3.5 shrink-0 text-muted transition-colors group-hover:text-toned"
                  />
                  <span class="truncate font-mono text-xs">{{ displayed.branchLabel }}</span>
                </span>
                <span
                  v-if="displayed.isDirty"
                  class="size-2 shrink-0 rounded-full bg-warning ring-2 ring-warning/25"
                  aria-hidden="true"
                />
              </template>
            </div>
          </Transition>
        </div>

        <template #trailing>
          <UIcon
            name="i-tabler-chevron-down"
            class="ms-0.5 size-3.5 shrink-0 text-muted transition-transform duration-150 motion-reduce:transition-none group-hover:text-default"
            :class="isProjectPickerOpen && 'rotate-180 text-highlighted'"
          />
        </template>
      </UButton>
    </UTooltip>

    <template #content>
      <RepoSwitcher
        workspace
        @close="isProjectPickerOpen = false"
      />
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { useGitStore } from '@renderer/stores/git'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useProjectPicker } from '@renderer/composables/useProjectPicker'
import { useDetachedHeadSha } from '@renderer/composables/useDetachedHeadSha'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { atHub } from '@renderer/composables/hubState'
import { prefersReducedMotion, veilUp } from '@renderer/composables/spaceVeil'
import RepoSwitcher from './picker/RepoSwitcher.vue'

interface PillSnapshot {
  key: number
  identity: string
  workspaceName: string
  activeFolderName: string | null
  branchLabel: string | null
  isDirty: boolean
}

const appStore = useAppStore()
const gitStore = useGitStore()
const workspaceStore = useWorkspaceStore()
const { isProjectPickerOpen } = useProjectPicker()

// Cap how long the pill holds the outgoing snapshot waiting for a slow repo's
// `gitStatus` before rolling in the new workspace name anyway.
const BRANCH_WAIT_CAP_MS = 150

const branch = computed(() => gitStore.branch)
const isDirty = computed(() => gitStore.isDirty)

// Trigger label: the workspace name (the sole folder's name when single-root),
// falling back to the open project's name.
const workspaceName = computed(
  () => workspaceStore.name ?? appStore.currentProject?.name ?? 'No Folder'
)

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

// Detached HEAD reads as `HEAD` off git; show the short SHA instead. A non-git
// folder has no branch at all — the trigger then renders the name with no divider.
const detachedSha = useDetachedHeadSha(() => branch.value)
const branchLabel = computed<string | null>(() => {
  if (!branch.value) return null
  if (branch.value === 'HEAD') return detachedSha.value ?? 'detached'
  return branch.value
})

const currentIdentity = computed(
  () => `${shownSpaceId.value ?? ''}|${workspaceStore.activeRepoPath ?? ''}`
)

const branchWaitExpired = ref(false)
let branchCapTimer: ReturnType<typeof setTimeout> | null = null

const settling = computed(
  () => appStore.isSwitchingSpace || (gitStore.branchPending && !branchWaitExpired.value)
)

const displayed = ref<PillSnapshot>({
  key: 0,
  identity: currentIdentity.value,
  workspaceName: workspaceName.value,
  activeFolderName: activeFolderName.value,
  branchLabel: branchLabel.value,
  isDirty: isDirty.value
})

watch(
  () => gitStore.branchPending,
  (pending) => {
    if (branchCapTimer !== null) {
      clearTimeout(branchCapTimer)
      branchCapTimer = null
    }
    branchWaitExpired.value = false
    if (!pending) return
    branchCapTimer = setTimeout(() => {
      branchCapTimer = null
      branchWaitExpired.value = true
    }, BRANCH_WAIT_CAP_MS)
  },
  { flush: 'sync' }
)

// Keep the outgoing snapshot intact while a switch clears and reloads git state,
// then roll the settled incoming snapshot in from below as one unit. Same-repo
// updates (dirty dot, branch change in terminal) update in place without rolling.
watch([settling, currentIdentity, workspaceName, activeFolderName, branchLabel, isDirty], () => {
  if (settling.value) return
  const prev = displayed.value
  const id = currentIdentity.value
  const switched = id !== prev.identity && prev.identity !== '|'
  const roll = switched && !atHub.value && !veilUp.value && !prefersReducedMotion()
  displayed.value = {
    key: roll ? prev.key + 1 : prev.key,
    identity: id,
    workspaceName: workspaceName.value,
    activeFolderName: activeFolderName.value,
    branchLabel: branchLabel.value,
    isDirty: isDirty.value
  }
})

onBeforeUnmount(() => {
  if (branchCapTimer !== null) {
    clearTimeout(branchCapTimer)
    branchCapTimer = null
  }
})

// Full name (plus folder and branch when shown) for the hover tooltip so long
// truncated names stay readable without resizing the pill.
const tooltipText = computed(() => {
  const parts = [workspaceName.value]
  if (activeFolderName.value && activeFolderName.value !== workspaceName.value) {
    parts.push(activeFolderName.value)
  }
  if (branchLabel.value) parts.push(branchLabel.value)
  return parts.join(' · ')
})

// Starts with the visible text (name, folder badge, branch) so voice control
// users can say what they see; the dirty dot is spelled out after it.
const triggerLabel = computed(() => {
  const parts = [workspaceName.value]
  if (activeFolderName.value && activeFolderName.value !== workspaceName.value)
    parts.push(activeFolderName.value)
  if (branchLabel.value) parts.push(branchLabel.value)
  const dirty = branchLabel.value && isDirty.value ? ', uncommitted changes' : ''
  return `${parts.join(' ')}${dirty} — project picker`
})
</script>
