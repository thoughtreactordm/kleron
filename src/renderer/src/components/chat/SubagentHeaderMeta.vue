<template>
  <div class="flex min-w-0 flex-wrap items-center gap-2">
    <UIcon
      name="i-lucide-bot"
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
      class="font-mono"
    />
    <UBadge
      :label="statusLabel"
      :color="statusColor"
      size="sm"
      variant="subtle"
      :leading-icon="isRunning ? 'i-lucide-loader-circle' : undefined"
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
 * One subagent's identity line — icon, title, role/model badges, status pill
 * and duration. Shared by SubagentModal and ChatSubagentDrawer, which present
 * the same subagent in two different containers.
 *
 * ChatSubagentCard deliberately does NOT use this: its header splits the same
 * values across two flex groups either side of a collapse chevron, so folding
 * it in here would need enough slots to cost more than it saves.
 *
 * Values come from `useSubagentStatus` — pass them straight through rather
 * than calling it again here, so the caller keeps ownership of the live clock
 * (which only ticks while its own container is visible).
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
