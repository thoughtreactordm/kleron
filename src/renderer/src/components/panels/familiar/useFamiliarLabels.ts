import { computed } from 'vue'
import type { Run } from '@shared/familiar/types'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useKanbanStore } from '@renderer/stores/kanban'

/**
 * Names for the ids a run carries: its goal card's title, an upkeep run's
 * template or a chain's land run, and its project access's name (the id runs
 * call `accessId`).
 */
export function useFamiliarLabels(): {
  goalLabel: (run: Run) => string
  accessName: (accessId: string) => string
} {
  const familiar = useFamiliarStore()
  const kanban = useKanbanStore()
  const cardTitles = computed(() => new Map(kanban.allCards.map((c) => [c.taskId, c.title])))
  const accessNames = computed(() => new Map(familiar.accesses.map((a) => [a.id, a.name])))

  return {
    goalLabel: (run) => {
      if (run.job) return `Upkeep: ${run.job.title}`
      if (run.recovery?.land) return 'Land the phase branch: push and open the PR'
      if (run.recovery?.goal) return run.recovery.goal.title
      return run.goalRef ? (cardTitles.value.get(run.goalRef) ?? run.goalRef) : 'No goal'
    },
    accessName: (id) => accessNames.value.get(id) ?? 'Unknown project access'
  }
}
