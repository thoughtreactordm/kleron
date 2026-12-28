import { displayableModel, type ModelLabelFn } from '@renderer/composables/useSubagentStatus'
import type { BackgroundTask } from '@shared/streamEvents'

export const MAX_SUBAGENT_TABS = 5

export interface SubagentTabSplit {
  tabs: BackgroundTask[]
  history: BackgroundTask[]
}

/**
 * Every running task gets a tab, even past `max`. Remaining slots go to the newest finished tasks.
 * The selected task always gets a tab, replacing the oldest non-running one, or appended if every
 * tab is running. History is everything else, newest first.
 */
export function splitSubagentTabs(
  tasks: BackgroundTask[],
  selectedId: string | null,
  max = MAX_SUBAGENT_TABS
): SubagentTabSplit {
  const isActive = (t: BackgroundTask): boolean => t.status === 'running' || t.status === 'queued'

  const running = tasks
    .filter((t) => t.status === 'running')
    .sort((a, b) => b.startedAt - a.startedAt)

  const queued = tasks
    .filter((t) => t.status === 'queued')
    .sort(
      (a, b) =>
        (a.queuePosition ?? Number.POSITIVE_INFINITY) -
          (b.queuePosition ?? Number.POSITIVE_INFINITY) || a.startedAt - b.startedAt
    )

  const active = [...running, ...queued]

  const finished = tasks.filter((t) => !isActive(t)).sort((a, b) => b.startedAt - a.startedAt)

  const remainingSlots = Math.max(0, max - active.length)
  const finishedTabs = finished.slice(0, remainingSlots)

  const tabs = [...active, ...finishedTabs]

  if (selectedId) {
    const isSelectedInTabs = tabs.some((t) => t.id === selectedId)
    if (!isSelectedInTabs) {
      const selectedTask = tasks.find((t) => t.id === selectedId)
      if (selectedTask) {
        const nonRunningIndices = tabs
          .map((t, idx) => (!isActive(t) ? idx : -1))
          .filter((idx) => idx !== -1)

        if (nonRunningIndices.length > 0) {
          let oldestIdx = nonRunningIndices[0]
          for (const idx of nonRunningIndices) {
            if (tabs[idx].startedAt < tabs[oldestIdx].startedAt) {
              oldestIdx = idx
            }
          }
          tabs.splice(oldestIdx, 1, selectedTask)
        } else {
          tabs.push(selectedTask)
        }
      }
    }
  }

  const tabIds = new Set(tabs.map((t) => t.id))
  const history = tasks.filter((t) => !tabIds.has(t.id)).sort((a, b) => b.startedAt - a.startedAt)

  return { tabs, history }
}

/** Secondary text for a tab tooltip / menu row: role, model and short id. */
export function subagentTabDetail(task: BackgroundTask, modelLabel?: ModelLabelFn): string {
  const parts: string[] = []
  if (task.subagent?.role) {
    parts.push(task.subagent.role)
  }
  const model = displayableModel(task.subagent?.model)
  if (model) {
    parts.push(modelLabel?.(model) ?? model)
  }
  const shortId = task.id ? task.id.slice(0, 8) : ''
  if (shortId) {
    parts.push(shortId)
  }
  return parts.join(' · ')
}
