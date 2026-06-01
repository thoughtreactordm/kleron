<template>
  <div class="flex items-center gap-2 px-3 py-1.5 border-b border-default shrink-0">
    <UIcon
      name="i-lucide-git-branch"
      class="size-3.5 text-muted shrink-0"
    />
    <span class="text-xs font-medium truncate">{{ gitStore.branch ?? 'HEAD' }}</span>
    <span
      v-if="gitStore.ahead > 0 || gitStore.behind > 0"
      class="text-xs text-muted shrink-0"
    >
      <span
        v-if="gitStore.ahead > 0"
        title="Commits ahead of remote"
        >&uarr;{{ gitStore.ahead }}</span
      >
      <span
        v-if="gitStore.behind > 0"
        title="Commits behind remote"
        >&darr;{{ gitStore.behind }}</span
      >
    </span>
    <span class="flex-1" />
    <UButton
      icon="i-lucide-refresh-cw"
      size="xs"
      variant="ghost"
      color="neutral"
      title="Refresh"
      :loading="refreshing"
      @click="emit('refresh')"
    />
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
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useGitStore } from '@renderer/stores/git'
import type { ContextMenuItem } from '@nuxt/ui'

defineProps<{
  refreshing: boolean
}>()

const emit = defineEmits<{
  (e: 'refresh'): void
  (e: 'stash'): void
  (e: 'stash-pop'): void
  (e: 'discard-all'): void
}>()

const gitStore = useGitStore()

const overflowItems = computed<ContextMenuItem[][]>(() => [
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
      label: 'Discard All Changes',
      icon: 'i-lucide-trash-2',
      color: 'error' as const,
      onSelect: () => emit('discard-all')
    }
  ]
])
</script>
