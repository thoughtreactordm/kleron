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
        class="group h-8 w-[min(24rem,42vw)] gap-2 rounded-lg px-2.5 text-default cursor-pointer"
        :class="
          isProjectPickerOpen
            ? 'bg-elevated dark:bg-accented/75 ring-primary/45'
            : 'bg-default dark:bg-elevated hover:bg-elevated dark:hover:bg-accented/75'
        "
        :aria-label="triggerLabel"
      >
        <div
          :key="contentFadeKey"
          class="flex min-w-0 flex-1 items-center justify-center gap-2"
          :class="
            contentHidden
              ? 'opacity-0'
              : contentFading && 'animate-space-fade-in motion-reduce:animate-none'
          "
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
          <span class="type-item-title min-w-0 truncate text-highlighted">{{ workspaceName }}</span>
          <UBadge
            v-if="activeFolderName && activeFolderName !== workspaceName"
            :label="activeFolderName"
            color="secondary"
            variant="subtle"
            size="md"
            class="shrink-0 max-w-[120px] py-0.5"
          />
          <template v-if="branchLabel">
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
              <span class="truncate font-mono text-xs">{{ branchLabel }}</span>
            </span>
            <span
              v-if="isDirty"
              class="size-2 shrink-0 rounded-full bg-warning ring-2 ring-warning/25"
              aria-hidden="true"
            />
          </template>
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
import { prefersReducedMotion, SPACE_FADE_MS, veilUp } from '@renderer/composables/spaceVeil'
import RepoSwitcher from './picker/RepoSwitcher.vue'

const appStore = useAppStore()
const gitStore = useGitStore()
const workspaceStore = useWorkspaceStore()
const { isProjectPickerOpen } = useProjectPicker()

// Cap how long the pill waits for a slow repo's `gitStatus` before revealing
// the workspace name anyway.
const BRANCH_WAIT_CAP_MS = 150

const branchWaitExpired = ref(false)
const contentFadeKey = ref(0)
const contentFading = ref(false)
let branchCapTimer: ReturnType<typeof setTimeout> | null = null
let contentFadeTimer: ReturnType<typeof setTimeout> | null = null

const contentHidden = computed(
  () => appStore.isSwitchingSpace || (gitStore.branchPending && !branchWaitExpired.value)
)

function clearTimers(): void {
  if (branchCapTimer !== null) {
    clearTimeout(branchCapTimer)
    branchCapTimer = null
  }
  if (contentFadeTimer !== null) {
    clearTimeout(contentFadeTimer)
    contentFadeTimer = null
  }
}

function triggerContentFade(): void {
  if (contentFadeTimer !== null) {
    clearTimeout(contentFadeTimer)
    contentFadeTimer = null
  }
  if (atHub.value || veilUp.value || prefersReducedMotion()) {
    contentFading.value = false
    return
  }
  contentFadeKey.value += 1
  contentFading.value = true
  contentFadeTimer = setTimeout(() => {
    contentFadeTimer = null
    contentFading.value = false
  }, SPACE_FADE_MS)
}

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

// Hold the centered content hidden while a space or active-repo switch clears
// and reloads git state, then fade the whole settled cluster in together once.
watch(
  contentHidden,
  (hidden, prev) => {
    if (prev && !hidden) triggerContentFade()
  },
  { flush: 'sync' }
)

// When space or active folder changes without an async git wait (e.g. a switch
// where branch state was already settled), still run the 120ms content fade.
watch(
  [shownSpaceId, () => workspaceStore.activeRepoPath],
  ([nextSpace, nextRepo], [prevSpace, prevRepo]) => {
    if (contentHidden.value) return
    const spaceChanged = nextSpace !== null && prevSpace !== null && nextSpace !== prevSpace
    const repoChanged = nextRepo !== null && prevRepo !== null && nextRepo !== prevRepo
    if (spaceChanged || repoChanged) triggerContentFade()
  },
  { flush: 'sync' }
)

onBeforeUnmount(clearTimers)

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
