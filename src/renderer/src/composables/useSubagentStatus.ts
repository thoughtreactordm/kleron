// Status, title and duration for one spawned subagent — shared by
// ChatSubagentCard, SubagentModal and AgentRunCard so the label/colour maps and
// the running clock live in one place.

import { computed, onBeforeUnmount, ref, watch, type ComputedRef } from 'vue'
import { formatDuration } from '@renderer/components/agents/runFormat'
import type { BackgroundTask } from '@shared/streamEvents'

/** `untracked` = no live or persisted task, only the prompt parsed from the tool input. */
export type SubagentStatus = BackgroundTask['status'] | 'untracked'

export const SUBAGENT_STATUS_LABELS: Record<SubagentStatus, string> = {
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
  abandoned: 'Stopped waiting',
  untracked: 'Not tracked'
}

export const SUBAGENT_STATUS_COLORS: Record<
  SubagentStatus,
  'primary' | 'success' | 'error' | 'neutral'
> = {
  running: 'primary',
  done: 'success',
  failed: 'error',
  abandoned: 'neutral',
  untracked: 'neutral'
}

/** Values parsed from the persisted tool-use input, used when the task lacks them. */
export interface SubagentFallback {
  role?: string
  model?: string
  label?: string
}

export function subagentTitle(
  task: BackgroundTask | undefined,
  fallback?: SubagentFallback
): string {
  return fallback?.label || task?.subagent?.role || fallback?.role || task?.label || 'Subagent'
}

/** Takes `nowMs` so a list of rows can share one clock instead of one interval each. */
export function subagentDuration(task: BackgroundTask | undefined, nowMs: number): string {
  if (!task?.startedAt) return ''
  const endMs = task.status === 'running' ? nowMs : (task.finishedAt ?? task.startedAt)
  return formatDuration(new Date(task.startedAt).toISOString(), new Date(endMs).toISOString())
}

/**
 * Call from `setup()`. `task`/`fallback` are getters so the computeds track a
 * prop or store lookup. The 1s clock runs only while the task is running and
 * `visible()` is true (the modal stays mounted while closed).
 */
export function useSubagentStatus(
  task: () => BackgroundTask | undefined,
  fallback?: () => SubagentFallback | undefined,
  visible: () => boolean = () => true
): {
  status: ComputedRef<SubagentStatus>
  isRunning: ComputedRef<boolean>
  statusLabel: ComputedRef<string>
  statusColor: ComputedRef<(typeof SUBAGENT_STATUS_COLORS)[SubagentStatus]>
  title: ComputedRef<string>
  role: ComputedRef<string | undefined>
  model: ComputedRef<string | undefined>
  durationLabel: ComputedRef<string>
} {
  const status = computed<SubagentStatus>(() => task()?.status ?? 'untracked')
  const isRunning = computed(() => status.value === 'running')

  const now = ref(Date.now())
  let timer: ReturnType<typeof setInterval> | null = null
  watch(
    () => isRunning.value && visible(),
    (tick) => {
      if (tick && timer === null) {
        now.value = Date.now()
        timer = setInterval(() => (now.value = Date.now()), 1000)
      } else if (!tick && timer !== null) {
        clearInterval(timer)
        timer = null
      }
    },
    { immediate: true }
  )
  onBeforeUnmount(() => {
    if (timer !== null) clearInterval(timer)
  })

  return {
    status,
    isRunning,
    statusLabel: computed(() => SUBAGENT_STATUS_LABELS[status.value]),
    statusColor: computed(() => SUBAGENT_STATUS_COLORS[status.value]),
    title: computed(() => subagentTitle(task(), fallback?.())),
    role: computed(() => task()?.subagent?.role ?? fallback?.()?.role),
    model: computed(() => task()?.subagent?.model ?? fallback?.()?.model),
    durationLabel: computed(() => subagentDuration(task(), now.value))
  }
}
