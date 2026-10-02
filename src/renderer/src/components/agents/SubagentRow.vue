<template>
  <UButton
    color="neutral"
    variant="ghost"
    block
    size="xs"
    class="justify-between gap-1.5 px-0.5 py-1 text-left"
    @click.stop="emit('open')"
  >
    <span class="flex min-w-0 items-center gap-1.5">
      <UIcon
        :name="SUBAGENT_STATUS_ICONS[task.status]"
        class="size-3.5 shrink-0"
        :class="task.status === 'running' ? 'animate-spin text-primary' : 'text-dimmed'"
      />
      <span class="truncate">{{ subagentTitle(task) }}</span>
      <span
        v-if="model"
        class="shrink-0 truncate font-mono text-dimmed"
        >{{ model }}</span
      >
    </span>
    <span class="flex shrink-0 items-center gap-1.5">
      <span class="tabular-nums text-dimmed">{{ subagentDuration(task, now) }}</span>
      <DelegateRouteBadge
        v-if="task.route"
        :route="task.route"
      />
      <UBadge
        :label="SUBAGENT_STATUS_LABELS[task.status]"
        :color="SUBAGENT_STATUS_COLORS[task.status]"
        size="sm"
        variant="subtle"
      />
      <UIcon
        name="i-lucide-maximize-2"
        class="size-3 shrink-0 text-dimmed"
      />
    </span>
  </UButton>
</template>

<script setup lang="ts">
import type { BackgroundTask } from '@shared/streamEvents'
import {
  subagentTitle,
  SUBAGENT_STATUS_LABELS,
  SUBAGENT_STATUS_COLORS,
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
