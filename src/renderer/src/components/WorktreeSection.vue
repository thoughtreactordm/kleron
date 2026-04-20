<template>
  <UCollapsible
    v-model:open="isOpen"
    class="shrink-0"
  >
    <!-- Trigger: header row with chevron, label, count badge -->
    <button
      class="flex items-center gap-2 w-full px-2 py-1.5 text-xs font-semibold text-default hover:bg-elevated/50 transition-colors"
      :aria-label="isOpen ? 'Collapse Active Worktrees' : 'Expand Active Worktrees'"
    >
      <UIcon
        name="i-lucide-chevron-right"
        class="size-4 transition-transform duration-200"
        :class="{ 'rotate-90': isOpen }"
      />
      <span>Active Worktrees</span>
      <UBadge
        v-if="worktreesStore.count > 0"
        size="sm"
        color="neutral"
        :label="String(worktreesStore.count)"
      />
    </button>
    <template #content>
      <div class="px-2 pb-2">
        <template v-if="worktreesStore.activeWorktrees.length > 0">
          <WorktreeRow
            v-for="wt in worktreesStore.activeWorktrees"
            :key="wt.id"
            :worktree="wt"
            :is-active="timelineStore.activeWorktreeFilter === wt.id"
            @click="toggleWorktreeFilter(wt.id)"
            @run-dev="$emit('run-dev', wt)"
            @review="$emit('review', wt)"
            @merge="$emit('merge', wt)"
            @discard="$emit('discard', wt)"
          />
        </template>
        <p
          v-else
          class="text-xs text-muted py-2"
        >
          No active worktrees
        </p>
      </div>
    </template>
  </UCollapsible>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useWorktreesStore } from '@renderer/stores/worktrees'
import { useTimelineStore } from '@renderer/stores/timeline'
import type { WorktreeInfo } from '@renderer/types/worktree'
import WorktreeRow from './WorktreeRow.vue'

defineEmits<{
  'run-dev': [wt: WorktreeInfo]
  review: [wt: WorktreeInfo]
  merge: [wt: WorktreeInfo]
  discard: [wt: WorktreeInfo]
}>()

const isOpen = ref(true)

const worktreesStore = useWorktreesStore()
const timelineStore = useTimelineStore()

function toggleWorktreeFilter(id: string): void {
  if (timelineStore.activeWorktreeFilter === id) {
    timelineStore.setActiveWorktreeFilter(null)
  } else {
    timelineStore.setActiveWorktreeFilter(id)
  }
}
</script>
