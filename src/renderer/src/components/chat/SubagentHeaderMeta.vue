<template>
  <div class="flex min-w-0 flex-wrap items-center gap-2">
    <UIcon
      name="i-tabler-robot"
      class="size-4 shrink-0 text-primary"
      :class="wrapTitle && 'mt-1 self-start'"
    />
    <!-- Wrapped, the title claims the rest of the icon's line so it doesn't
         wrap into a narrow column beside the badges. -->
    <span
      class="font-semibold text-highlighted"
      :class="wrapTitle ? 'min-w-0 basis-[calc(100%-1.5rem)] break-words' : 'truncate'"
      >{{ title }}</span
    >
    <UBadge
      v-if="role"
      :label="role"
      size="sm"
      variant="subtle"
      color="neutral"
    />
    <UBadge
      v-if="model"
      :label="model"
      size="sm"
      variant="subtle"
      color="neutral"
    />
    <UBadge
      :label="statusLabel"
      :color="statusColor"
      size="sm"
      variant="subtle"
      :leading-icon="isRunning ? 'i-tabler-loader-2' : undefined"
      :ui="isRunning ? { leadingIcon: 'animate-spin' } : undefined"
    />
    <span
      v-if="durationLabel"
      class="text-xs tabular-nums text-muted"
      >{{ durationLabel }}</span
    >
  </div>
</template>

<script setup lang="ts">
import type { SUBAGENT_STATUS_COLORS } from '@renderer/composables/useSubagentStatus'

/**
 * Shared by SubagentModal and ChatSubagentDrawer. ChatSubagentCard doesn't use it: its header
 * splits these values around a collapse chevron. Pass the caller's `useSubagentStatus` values in;
 * don't call it again here, so the caller keeps the live clock, which ticks only while visible.
 */
defineProps<{
  title: string
  role?: string
  model?: string
  statusLabel: string
  statusColor: (typeof SUBAGENT_STATUS_COLORS)[keyof typeof SUBAGENT_STATUS_COLORS]
  isRunning: boolean
  durationLabel: string
  /** Wrap a long title instead of truncating it (the modal has room; the drawer doesn't). */
  wrapTitle?: boolean
}>()
</script>
