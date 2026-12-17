<template>
  <span
    v-if="mode === 'compact'"
    class="shrink-0 tabular-nums"
    >{{ compactDuration }}</span
  >

  <UTooltip
    v-else-if="mode === 'table-duration'"
    :text="durationDetail"
    :disabled="!durationDetail"
  >
    <span class="text-xs text-muted">{{ durationLabel }}</span>
  </UTooltip>

  <template v-else>
    <span
      v-if="inline && time.waiting"
      :class="wrapperClass"
    >
      <UTooltip text="Time waiting on your input">
        <span
          class="inline-flex items-center gap-1 text-xs tabular-nums"
          :class="group.waitingSince ? 'text-warning' : 'text-muted'"
        >
          <UIcon
            name="i-lucide-hourglass"
            class="size-3.5 shrink-0"
          />
          {{ formatMs(time.waiting) }}
        </span>
      </UTooltip>
    </span>

    <template v-else-if="!inline">
      <UTooltip
        v-if="time.waiting !== undefined"
        text="Time waiting on your input"
        disabled
      >
        <span
          class="inline-flex items-center gap-1 tabular-nums"
          :class="group.waitingSince ? 'text-warning' : 'text-default'"
        >
          {{ formatMs(time.waiting) }}
        </span>
      </UTooltip>

      <span
        v-else
        class="text-dimmed"
        >—</span
      >
    </template>
  </template>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { ConversationRunGroup } from '@shared/agents/run'
import { isActiveRunStatus } from '@shared/agents/run'
import { useSharedNowWhile } from '@renderer/composables/useSubagentStatus'
import { formatDuration, formatMs, runGroupEnd, runTime } from './runFormat'

const props = withDefaults(
  defineProps<{
    group: ConversationRunGroup
    mode?: 'compact' | 'table-duration' | 'table-waiting'
    inline?: boolean
    wrapperClass?: string | (string | undefined)[] | Record<string, boolean>
  }>(),
  {
    mode: 'compact',
    inline: false,
    wrapperClass: undefined
  }
)

const now = useSharedNowWhile(() => isActiveRunStatus(props.group.status))

const compactDuration = computed(() =>
  formatDuration(props.group.startedAt, runGroupEnd(props.group, now.value))
)

const time = computed(() => runTime(props.group, now.value))

const durationLabel = computed((): string => {
  const ms = time.value.busy ?? time.value.wall
  return ms === undefined ? '—' : formatMs(ms)
})

const durationDetail = computed((): string | undefined => {
  if (time.value.busy === undefined || time.value.wall === undefined) return undefined
  return `Busy ${formatMs(time.value.busy)}, waits excluded · wall time ${formatMs(time.value.wall)}`
})
</script>
