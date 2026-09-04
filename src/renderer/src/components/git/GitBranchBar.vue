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

      <!-- Branch display — the mini-picker slot filled by WS19-7; a read-only
           branch label until then. -->
      <UIcon
        name="i-lucide-git-branch"
        class="size-3.5 text-muted shrink-0"
      />
      <span class="text-xs font-medium truncate">{{ gitStore.branch ?? 'HEAD' }}</span>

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
      <UTooltip text="Pull">
        <UButton
          icon="i-lucide-arrow-down-to-line"
          size="xs"
          variant="ghost"
          color="neutral"
          :loading="loading.pull"
          @click="emit('pull')"
        />
      </UTooltip>
      <UTooltip text="Push">
        <UButton
          icon="i-lucide-arrow-up-from-line"
          size="xs"
          variant="ghost"
          color="neutral"
          :loading="loading.push"
          @click="emit('push')"
        />
      </UTooltip>
      <UTooltip text="Fetch">
        <UButton
          icon="i-lucide-cloud-download"
          size="xs"
          variant="ghost"
          color="neutral"
          :loading="loading.fetch"
          @click="emit('fetch')"
        />
      </UTooltip>
      <UTooltip text="Refresh">
        <UButton
          icon="i-lucide-refresh-cw"
          size="xs"
          variant="ghost"
          color="neutral"
          :loading="refreshing"
          @click="emit('refresh')"
        />
      </UTooltip>
      <span class="flex-1" />
      <UDropdownMenu
        :items="overflowItems"
        :content="{ align: 'end' }"
      >
        <UButton
          icon="i-lucide-ellipsis"
          size="xs"
          variant="ghost"
          color="neutral"
        />
      </UDropdownMenu>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useGitStore } from '@renderer/stores/git'
import { useAppStore } from '@renderer/stores/app'
import type { DropdownMenuItem } from '@nuxt/ui'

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
      children: [
        props.mergeBranches.map((b) => ({
          label: b,
          onSelect: () => emit('merge', b)
        }))
      ]
    },
    {
      label: 'Rebase…',
      icon: 'i-lucide-git-pull-request-arrow',
      disabled: noBranches.value,
      children: [
        props.mergeBranches.map((b) => ({
          label: b,
          onSelect: () => emit('rebase', b)
        }))
      ]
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
