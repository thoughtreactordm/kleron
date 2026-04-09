<template>
  <!--
    Per WS-A §Architecture (subset model, resolved OQ#3): the tab strip shows
    only worktrees with an active preview session. Until the mount/CDP card
    lands `previewStore.sessions` is always empty, so the strip collapses to
    a header that announces the BUILD view and the active project.
  -->
  <div class="flex items-center gap-1 border-b border-default px-2 py-1 shrink-0">
    <UIcon name="i-lucide-blocks" class="size-4 text-muted" />
    <span class="text-xs font-medium text-muted">BUILD</span>

    <template v-if="previewStore.sessions.length > 0">
      <div class="mx-2 h-4 w-px bg-default" />
      <UButton
        v-for="session in previewStore.sessions"
        :key="session.id"
        :label="session.worktreeId"
        size="xs"
        variant="ghost"
        color="neutral"
        :icon="iconForStatus(session.status)"
      />
    </template>

    <template v-else>
      <span class="ml-2 text-xs text-muted/80 truncate">
        {{ projectLabel || 'No project open' }}
      </span>
    </template>

    <div class="ml-auto flex items-center gap-1">
      <UBadge
        v-if="modeBadge"
        :label="modeBadge.label"
        :color="modeBadge.color"
        variant="soft"
        size="sm"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import type { PreviewStatus } from '@shared/builder/preview'

const appStore = useAppStore()
const previewStore = usePreviewSessionsStore()

const projectLabel = computed(() => {
  return appStore.currentProject?.name ?? null
})

const modeBadge = computed(() => {
  const support = previewStore.currentProjectSupport
  if (!support) return null
  switch (support.mode) {
    case 'full':
      return { label: 'Full', color: 'success' as const }
    case 'beta':
      return { label: 'Beta', color: 'warning' as const }
    case 'preview-only':
      return { label: 'Preview only', color: 'neutral' as const }
    default:
      return null
  }
})

function iconForStatus(status: PreviewStatus): string {
  switch (status) {
    case 'idle':
      return 'i-lucide-circle'
    case 'starting':
      return 'i-lucide-loader-2'
    case 'ready':
      return 'i-lucide-circle-check'
    case 'sleeping':
      return 'i-lucide-moon'
    case 'crashed':
      return 'i-lucide-circle-alert'
    case 'stopped':
      return 'i-lucide-square'
  }
}
</script>
