<template>
  <!-- Run chip (spec-spec-to-ship K27): a check run's state on a kanban card
       and in the bottom bar. Clicking it opens the run's read-only log tab. -->
  <UTooltip
    :text="tooltip"
    disable-hoverable-content
    :ui="{ content: 'pointer-events-none' }"
  >
    <UBadge
      as="button"
      type="button"
      :label="label"
      :color="look.color"
      :icon="look.icon"
      variant="subtle"
      :size="size"
      class="cursor-pointer font-normal"
      :ui="{ leadingIcon: run.status === 'running' ? 'animate-spin' : undefined }"
      :aria-label="`${label}: open the check log`"
      @click.stop="openLog"
      @dblclick.stop
    />
  </UTooltip>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { isFailedResult, SHARED_CHECKOUT_LABEL, type CheckRunSummary } from '@shared/checks'
import { useChecksStore } from '@renderer/stores/checks'
import { notifyError } from '@renderer/utils/notifyError'

const props = withDefaults(defineProps<{ run: CheckRunSummary; size?: 'xs' | 'sm' }>(), {
  size: 'sm'
})

type ChipColor = 'info' | 'success' | 'error' | 'neutral'

const LOOKS: Record<CheckRunSummary['status'], { color: ChipColor; icon: string }> = {
  running: { color: 'info', icon: 'i-lucide-loader-circle' },
  passed: { color: 'success', icon: 'i-lucide-circle-check' },
  failed: { color: 'error', icon: 'i-lucide-circle-x' },
  cancelled: { color: 'neutral', icon: 'i-lucide-circle-slash' }
}

const look = computed(() => LOOKS[props.run.status])

const failedCount = computed(() => props.run.checks.filter(isFailedResult).length)

const label = computed(() => {
  switch (props.run.status) {
    case 'running':
      return 'Checks running'
    case 'passed':
      return 'Checks passed'
    case 'failed':
      return failedCount.value === 1 ? '1 check failed' : `${failedCount.value} checks failed`
    default:
      return 'Checks cancelled'
  }
})

const tooltip = computed(() =>
  [
    ...props.run.checks.map(
      (c) =>
        `${c.name}: ${c.status}${c.durationMs !== undefined ? ` (${(c.durationMs / 1000).toFixed(1)}s)` : ''}`
    ),
    ...(props.run.sharedCheckout ? [SHARED_CHECKOUT_LABEL] : []),
    'Click to open the log'
  ].join('\n')
)

function openLog(): void {
  try {
    useChecksStore().openLog(props.run)
  } catch (error) {
    notifyError({ title: "Couldn't open the check log", error })
  }
}
</script>
