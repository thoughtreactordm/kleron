<template>
  <UButton
    color="neutral"
    variant="ghost"
    block
    size="xs"
    class="justify-between gap-1.5 px-0.5 py-1 text-left"
    @click.stop="emit('open')"
  >
    <span class="flex min-w-0 flex-1 items-center gap-1.5">
      <UTooltip :text="SUBAGENT_STATUS_LABELS[subagentStatus(task)]">
        <UIcon
          :name="SUBAGENT_STATUS_ICONS[subagentStatus(task)]"
          role="img"
          :aria-label="`Status: ${SUBAGENT_STATUS_LABELS[subagentStatus(task)]}`"
          class="size-3.5 shrink-0"
          :class="task.status === 'running' ? 'animate-spin text-primary' : 'text-dimmed'"
        />
      </UTooltip>
      <!-- The model's outsized shrink factor makes it truncate before the title. -->
      <span class="min-w-0 truncate">{{ subagentTitle(task) }}</span>
      <span
        v-if="model"
        class="min-w-0 shrink-999 truncate font-mono text-dimmed"
        >{{ model }}</span
      >
    </span>
    <span class="flex shrink-0 items-center gap-1.5">
      <span class="tabular-nums text-dimmed">{{ subagentDuration(task, now) }}</span>
      <DelegateRouteBadge
        v-if="task.route"
        :route="task.route"
      />
    </span>
  </UButton>
</template>

<script setup lang="ts">
import type { BackgroundTask } from '@shared/streamEvents'
import {
  subagentStatus,
  subagentTitle,
  SUBAGENT_STATUS_LABELS,
  SUBAGENT_STATUS_ICONS,
  subagentDuration
} from '@renderer/composables/useSubagentStatus'
import DelegateRouteBadge from '@renderer/components/chat/DelegateRouteBadge.vue'

/** One subagent in an Agents panel list; clicking it opens the detail modal. */
defineProps<{
  task: BackgroundTask
  /** Display model, already resolved by the list. */
  model?: string
  /** Shared live clock, for running durations. */
  now: number
}>()

const emit = defineEmits<{ open: [] }>()
</script>
