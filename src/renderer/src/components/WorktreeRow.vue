<template>
  <div
    class="flex items-center gap-2 py-2 px-2 rounded cursor-pointer hover:bg-elevated/50 transition-colors"
    :class="{ 'border-l-2 border-primary bg-elevated/30': isActive }"
    @click="$emit('click')"
  >
    <!-- Agent label -->
    <span class="text-xs font-medium text-default truncate min-w-0">{{ worktree.agentLabel }}</span>

    <!-- Status badge -->
    <UBadge size="sm" :color="statusColor" :label="statusLabel" />

    <!-- Spacer -->
    <span class="flex-1" />

    <!-- Action buttons for done worktrees -->
    <div v-if="worktree.status === 'done'" class="flex items-center gap-1">
      <UTooltip text="Run Dev Server">
        <UButton size="xs" variant="soft" color="success" icon="i-lucide-play" @click.stop="$emit('run-dev')" />
      </UTooltip>
      <UTooltip text="Review Changes">
        <UButton size="xs" variant="soft" color="primary" icon="i-lucide-eye" @click.stop="$emit('review')" />
      </UTooltip>
      <UTooltip text="Merge Branch">
        <UButton size="xs" variant="soft" color="primary" icon="i-lucide-git-merge" @click.stop="$emit('merge')" />
      </UTooltip>
      <UTooltip text="Discard">
        <UButton size="xs" variant="soft" color="error" icon="i-lucide-trash-2" @click.stop="$emit('discard')" />
      </UTooltip>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { WorktreeInfo } from '@renderer/types/worktree'

const props = defineProps<{
  worktree: WorktreeInfo
  isActive: boolean
}>()

defineEmits<{
  click: []
  'run-dev': []
  review: []
  merge: []
  discard: []
}>()

const statusColor = computed(() => {
  return props.worktree.status === 'running'
    ? 'success'
    : props.worktree.status === 'error'
      ? 'error'
      : 'neutral'
})

const statusLabel = computed(() => {
  return props.worktree.status === 'running'
    ? 'Running'
    : props.worktree.status === 'error'
      ? 'Error'
      : 'Done'
})
</script>
