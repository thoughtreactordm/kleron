<template>
  <div class="flex flex-col border-b border-default shrink-0">
    <!-- Row 1: repo name + branch — kept full-width; the mini-picker (WS19-7)
         lands here and needs the room. -->
    <div class="flex items-center gap-2 px-3 pt-1.5 pb-1">
      <!-- Active repo name — static; repo switching is the Project Picker's job -->
      <span
        v-if="repoName"
        class="text-xs font-semibold truncate shrink-0 max-w-[50%]"
        >{{ repoName }}</span
      >
      <span
        v-if="repoName"
        class="text-dimmed shrink-0"
        >│</span
      >

      <!-- Branch / worktree mini-picker (WS19-7) — drives the same global
           active-repo state as the top-bar Project Picker. -->
      <GitBranchMiniPicker />

      <!-- Ahead/behind badges (absorbed from the old branch bar) -->
      <span
        v-if="gitStore.ahead > 0 || gitStore.behind > 0"
        class="text-xs text-muted shrink-0"
      >
        <UTooltip
          v-if="gitStore.ahead > 0"
          text="Commits ahead of remote"
        >
          <span>&uarr;{{ gitStore.ahead }}</span>
        </UTooltip>
        <UTooltip
          v-if="gitStore.behind > 0"
          text="Commits behind remote"
        >
          <span>&darr;{{ gitStore.behind }}</span>
        </UTooltip>
      </span>
    </div>

    <!-- Row 2: operations toolbar -->
    <div class="flex items-center gap-1 px-2 pb-1">
      <IconButton
        label="Pull"
        icon="i-lucide-arrow-down-to-line"
        size="xs"
        variant="ghost"
        color="neutral"
        :loading="loading.pull"
        @click="emit('pull')"
      />
      <IconButton
        label="Push"
        icon="i-lucide-arrow-up-from-line"
        size="xs"
        variant="ghost"
        color="neutral"
        :loading="loading.push"
        @click="emit('push')"
      />
      <IconButton
        label="Fetch"
        icon="i-lucide-cloud-download"
        size="xs"
        variant="ghost"
        color="neutral"
        :loading="loading.fetch"
        @click="emit('fetch')"
      />
      <IconButton
        label="Refresh"
        icon="i-lucide-refresh-cw"
        size="xs"
        variant="ghost"
        color="neutral"
        :loading="refreshing"
        @click="emit('refresh')"
      />
      <span class="flex-1" />
      <UDropdownMenu
        :items="overflowItems"
        :content="{ align: 'end' }"
      >
        <IconButton
          label="More git actions"
          icon="i-lucide-ellipsis"
          size="xs"
          variant="ghost"
          color="neutral"
        />
      </UDropdownMenu>
    </div>

    <CommandPickerModal
      v-model:open="branchPickerOpen"
      :title="branchPickerMode === 'merge' ? 'Merge branch' : 'Rebase onto branch'"
      :description="
        branchPickerMode === 'merge'
          ? `Select a branch to merge into ${gitStore.branch ?? 'HEAD'}`
          : `Select a branch to rebase ${gitStore.branch ?? 'HEAD'} onto`
      "
      :placeholder="
        branchPickerMode === 'merge'
          ? 'Search branches to merge…'
          : 'Search branches to rebase onto…'
      "
      :groups="branchPickerGroups"
      empty-text="No matching branches"
      @select="onBranchPicked"
    />
  </div>
</template>

<script setup lang="ts">
import IconButton from '@renderer/components/shared/IconButton.vue'
import CommandPickerModal from '@renderer/components/shared/CommandPickerModal.vue'
import { computed, ref } from 'vue'
import { useGitStore } from '@renderer/stores/git'
import { useAppStore } from '@renderer/stores/app'
import GitBranchMiniPicker from './GitBranchMiniPicker.vue'
import type { CommandPaletteGroup, CommandPaletteItem, DropdownMenuItem } from '@nuxt/ui'

interface BranchPickerItem extends CommandPaletteItem {
  branch: string
}

const props = defineProps<{
  refreshing: boolean
  loading: Record<string, boolean>
  /** Branches offered as merge/rebase targets (excludes the current branch). */
  mergeBranches: string[]
}>()

const emit = defineEmits<{
  (e: 'refresh'): void
  (e: 'pull'): void
  (e: 'push'): void
  (e: 'fetch'): void
  (e: 'stash'): void
  (e: 'stash-pop'): void
  (e: 'discard-all'): void
  (e: 'merge', branch: string): void
  (e: 'rebase', branch: string): void
}>()

const gitStore = useGitStore()
const appStore = useAppStore()

const repoName = computed(() => appStore.currentProject?.name ?? '')

const noBranches = computed(() => props.mergeBranches.length === 0)

const branchPickerOpen = ref(false)
const branchPickerMode = ref<'merge' | 'rebase'>('merge')

function openBranchPicker(mode: 'merge' | 'rebase'): void {
  branchPickerMode.value = mode
  branchPickerOpen.value = true
}

function shortenWorktreePath(p: string): string {
  const parts = p.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts.length <= 2 ? p : `…/${parts.slice(-2).join('/')}`
}

const branchPickerGroups = computed<CommandPaletteGroup<BranchPickerItem>[]>(() => {
  const allowed = new Set(props.mergeBranches)
  const held = gitStore.branches.heldByWorktree ?? {}
  const local = gitStore.branches.local.filter((b) => allowed.has(b))
  const remote = gitStore.branches.remote.filter((b) => allowed.has(b))
  const seen = new Set([...local, ...remote])
  const extra = props.mergeBranches.filter((b) => !seen.has(b))

  const toItem = (b: string, isRemote: boolean): BranchPickerItem => {
    const wt = held[b]
    const descParts: string[] = [isRemote ? 'Remote branch' : 'Local branch']
    if (wt) descParts.push(`worktree: ${shortenWorktreePath(wt)}`)
    return {
      label: b,
      description: descParts.join(' · '),
      icon: isRemote ? 'i-lucide-cloud' : 'i-lucide-git-branch',
      branch: b
    }
  }

  const groups: CommandPaletteGroup<BranchPickerItem>[] = []
  if (local.length > 0) {
    groups.push({ id: 'local', label: 'Local branches', items: local.map((b) => toItem(b, false)) })
  }
  if (remote.length > 0) {
    groups.push({
      id: 'remote',
      label: 'Remote branches',
      items: remote.map((b) => toItem(b, true))
    })
  }
  if (extra.length > 0) {
    groups.push({ id: 'other', label: 'Branches', items: extra.map((b) => toItem(b, false)) })
  }
  return groups
})

function onBranchPicked(item: CommandPaletteItem): void {
  const branch = (item as BranchPickerItem).branch
  if (!branch) return
  if (branchPickerMode.value === 'merge') emit('merge', branch)
  else emit('rebase', branch)
}

const overflowItems = computed<DropdownMenuItem[][]>(() => [
  [
    {
      label: 'Stash',
      icon: 'i-lucide-archive',
      onSelect: () => emit('stash')
    },
    {
      label: 'Stash Pop',
      icon: 'i-lucide-archive-restore',
      onSelect: () => emit('stash-pop')
    }
  ],
  [
    {
      label: 'Merge…',
      icon: 'i-lucide-git-merge',
      disabled: noBranches.value,
      onSelect: () => openBranchPicker('merge')
    },
    {
      label: 'Rebase…',
      icon: 'i-lucide-git-pull-request-arrow',
      disabled: noBranches.value,
      onSelect: () => openBranchPicker('rebase')
    }
  ],
  [
    {
      label: 'Discard All Changes',
      icon: 'i-lucide-trash-2',
      color: 'error' as const,
      onSelect: () => emit('discard-all')
    }
  ]
])
</script>
