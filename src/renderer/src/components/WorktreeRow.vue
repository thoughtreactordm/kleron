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
      <span class="text-muted">|</span>
      <UButton size="2xs" variant="link" color="primary" label="Review Changes" @click.stop="$emit('review')" />
      <span class="text-muted">|</span>
      <UButton size="2xs" variant="link" color="primary" label="Merge Branch" @click.stop="$emit('merge')" />
      <span class="text-muted">|</span>
      <UButton size="2xs" variant="link" color="error" label="Discard" @click.stop="$emit('discard')" />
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
