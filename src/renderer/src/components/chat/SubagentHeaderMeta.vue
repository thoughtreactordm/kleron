<template>
  <div
    class="flex min-w-0 flex-wrap items-center gap-2"
    :style="{ '--tool-hue': hue }"
  >
    <UTooltip :text="agentTooltip">
      <span
        class="chat-card-chip inline-flex size-6 shrink-0 items-center justify-center rounded-md ring-1 ring-inset ring-(--tool-hue)/25"
        :class="wrapTitle && 'mt-0.5 self-start'"
        :aria-label="agentTooltip"
      >
        <UIcon
          :name="brandIcon || 'i-tabler-robot'"
          class="size-3.5 text-(--tool-hue)"
          :class="{ 'motion-safe:animate-pulse': isRunning }"
        />
      </span>
    </UTooltip>
    <!-- Wrapped, the title claims the rest of the icon's line so it doesn't
         wrap into a narrow column beside the badges. -->
    <span
      class="type-item-title text-highlighted"
      :class="wrapTitle ? 'min-w-0 basis-[calc(100%-2rem)] break-words' : 'truncate'"
      >{{ title }}</span
    >
    <span
      v-if="roleLabel"
      class="shrink-0 text-xs text-muted"
      >{{ roleLabel }}</span
    >
    <span
      v-if="roleLabel && model"
      class="text-xs text-dimmed"
      aria-hidden="true"
      >·</span
    >
    <span
      v-if="model"
      class="shrink-0 text-xs text-muted"
      >{{ model }}</span
    >
    <span
      v-if="(roleLabel || model) && displayDuration"
      class="text-xs text-dimmed"
      aria-hidden="true"
      >·</span
    >
    <span
      v-if="displayDuration"
      class="text-xs tabular-nums text-dimmed"
      >{{ displayDuration }}</span
    >
    <UIcon
      v-if="showDoneIcon"
      name="i-tabler-check"
      class="size-3.5 shrink-0 text-success"
      aria-label="Done"
    />
    <UBadge
      v-else
      :label="statusLabel"
      :color="statusColor"
      size="sm"
      variant="subtle"
      :leading-icon="
        isRunning ? 'i-tabler-loader-2' : status === 'queued' ? 'i-tabler-clock' : undefined
      "
      :ui="isRunning ? { leadingIcon: 'animate-spin' } : undefined"
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type {
  SUBAGENT_STATUS_COLORS,
  SubagentStatus
} from '@renderer/composables/useSubagentStatus'
import type { TailwindPaletteColor } from '@shared/uiColors'

/**
 * Shared by SubagentModal and ChatSubagentDrawer. ChatSubagentCard doesn't use it: its header
 * splits these values around a collapse chevron. Pass the caller's `useSubagentStatus` values in;
 * don't call it again here, so the caller keeps the live clock, which ticks only while visible.
 */
const props = defineProps<{
  title: string
  role?: string
  model?: string
  brandIcon?: string
  brandLabel?: string
  brandColor?: TailwindPaletteColor
  status?: SubagentStatus
  statusLabel: string
  statusColor: (typeof SUBAGENT_STATUS_COLORS)[keyof typeof SUBAGENT_STATUS_COLORS]
  isRunning: boolean
  durationLabel: string
  /** Wrap a long title instead of truncating it (the modal has room; the drawer doesn't). */
  wrapTitle?: boolean
}>()

const hue = computed(() => {
  if (props.status === 'failed' || props.statusColor === 'error') return 'var(--ui-error)'
  return props.brandColor ? `var(--ui-${props.brandColor})` : 'var(--ui-primary)'
})

const roleLabel = computed(() => {
  const r = props.role?.trim()
  if (!r || r.toLowerCase() === props.title.trim().toLowerCase()) return undefined
  return r
})

const agentTooltip = computed(() => {
  const parts = [props.brandLabel, props.model].filter(Boolean)
  if (parts.length > 0) return parts.join(' · ')
  return props.role ? `Subagent · ${props.role}` : 'Delegated agent'
})

const displayDuration = computed(() =>
  props.durationLabel && props.durationLabel !== '0s' ? props.durationLabel : undefined
)

const showDoneIcon = computed(
  () => props.status === 'done' || (!props.status && props.statusLabel === 'Done')
)
</script>
