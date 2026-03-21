<template>
  <div
    class="flex items-center gap-2 h-8 px-2 rounded cursor-pointer hover:bg-elevated/50 transition-colors"
    :class="{ 'border-l-2 border-primary bg-elevated/30': isActive }"
    @click="$emit('click')"
  >
    <!-- Branch name -->
    <span class="text-sm text-default font-mono truncate min-w-0 flex-1">{{ worktree.branch }}</span>

    <!-- Agent label -->
    <span class="text-xs text-muted shrink-0">{{ worktree.agentLabel }}</span>

    <!-- Status badge -->
    <UBadge size="sm" :color="statusColor" :label="statusLabel" />

    <!-- CTAs for done worktrees -->
    <template v-if="worktree.status === 'done'">
      <div class="flex items-center gap-0.5 ml-1">
        <UTooltip text="Review Changes">
          <UButton size="2xs" variant="soft" color="primary" icon="i-lucide-eye" @click.stop="$emit('review')" />
        </UTooltip>
        <UTooltip text="Merge Branch">
          <UButton size="2xs" variant="soft" color="primary" icon="i-lucide-git-merge" @click.stop="$emit('merge')" />
        </UTooltip>
        <UTooltip text="Discard">
          <UButton size="2xs" variant="soft" color="error" icon="i-lucide-trash-2" @click.stop="$emit('discard')" />
        </UTooltip>
      </div>
    </template>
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
