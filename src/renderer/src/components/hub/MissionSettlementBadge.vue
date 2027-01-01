<template>
  <div class="inline-flex flex-wrap items-center gap-1.5">
    <UBadge
      v-if="badgeMeta"
      :color="badgeMeta.color"
      variant="subtle"
      size="xs"
      :icon="badgeMeta.icon"
      :label="badgeMeta.label"
    />

    <UButton
      v-if="prUrl"
      size="xs"
      color="primary"
      variant="link"
      icon="i-tabler-external-link"
      label="PR"
      @click="onOpenPr"
    />

    <template v-if="showActions && canSettle">
      <UButton
        size="xs"
        color="neutral"
        variant="soft"
        icon="i-tabler-git-merge"
        label="Merge"
        :loading="busyMode === 'merge'"
        :disabled="busyMode !== null"
        @click="emit('settle', 'merge')"
      />
      <UButton
        size="xs"
        color="neutral"
        variant="soft"
        icon="i-tabler-git-pull-request"
        label="Open PR"
        :loading="busyMode === 'pr'"
        :disabled="busyMode !== null"
        @click="emit('settle', 'pr')"
      />
      <UButton
        size="xs"
        color="neutral"
        variant="ghost"
        icon="i-tabler-trash"
        aria-label="Clean up worktree"
        :loading="busyMode === 'cleanup'"
        :disabled="busyMode !== null"
        @click="emit('settle', 'cleanup')"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { MissionSettlementMode, MissionSettlementStatus } from '@shared/missions'
import { openExternal } from '@renderer/utils/openExternal'

type BadgeColor = 'neutral' | 'primary' | 'secondary' | 'success' | 'info' | 'warning' | 'error'

const STATUS_META: Record<
  MissionSettlementStatus,
  { label: string; color: BadgeColor; icon: string }
> = {
  unsettled: { label: 'Unsettled', color: 'neutral', icon: 'i-tabler-git-branch' },
  proposed: { label: 'Ready to settle', color: 'info', icon: 'i-tabler-git-compare' },
  merging: { label: 'Merging', color: 'info', icon: 'i-tabler-loader-2' },
  merged: { label: 'Merged', color: 'success', icon: 'i-tabler-git-merge' },
  'pr-opened': { label: 'PR opened', color: 'primary', icon: 'i-tabler-git-pull-request' },
  conflict: { label: 'Conflict', color: 'warning', icon: 'i-tabler-alert-triangle' },
  discarded: { label: 'Discarded', color: 'neutral', icon: 'i-tabler-x' },
  cleaned: { label: 'Cleaned', color: 'neutral', icon: 'i-tabler-check' }
}

const props = withDefaults(
  defineProps<{
    status: MissionSettlementStatus | null
    hasWorktree?: boolean
    prUrl?: string | null
    showActions?: boolean
    busyMode?: MissionSettlementMode | null
  }>(),
  {
    hasWorktree: false,
    prUrl: null,
    showActions: false,
    busyMode: null
  }
)

const emit = defineEmits<{
  settle: [mode: MissionSettlementMode]
}>()

const badgeMeta = computed(() => (props.status ? STATUS_META[props.status] : null))

const canSettle = computed(() => {
  if (!props.hasWorktree) return false
  return props.status !== 'merged' && props.status !== 'pr-opened' && props.status !== 'cleaned'
})

function onOpenPr(): void {
  if (props.prUrl) void openExternal(props.prUrl)
}
</script>
