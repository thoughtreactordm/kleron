import { computed, watch, type ComputedRef } from 'vue'
import { isFailedResult, type CheckRunSummary } from '@shared/checks'
import type { KanbanCard } from '@shared/kanban'
import type { WidgetSpec } from '@renderer/utils/kleronToolWidget'
import { kanbanStatusMeta } from '@renderer/utils/kanbanMeta'
import { useChecksStore } from '@renderer/stores/checks'
import { useKanbanStore } from '@renderer/stores/kanban'

export type KleronCardSpec = Extract<WidgetSpec, { kind: 'card' }>

export interface KleronCardColumn {
  title: string
  icon: string
  color: string
}

/** What a card tool's row shows: live board data, or the tool's own result until the board loads. */
export function useKleronCard(spec: () => KleronCardSpec | null): {
  live: ComputedRef<KanbanCard | undefined>
  deleted: ComputedRef<boolean>
  title: ComputedRef<string>
  priority: ComputedRef<string>
  checkRun: ComputedRef<CheckRunSummary | null>
  failedChecks: ComputedRef<number>
  columns: ComputedRef<KleronCardColumn[]>
} {
  const kanban = useKanbanStore()
  const checks = useChecksStore()

  // Chat can render before the Kanban panel ever mounts. This loads the board but never creates it.
  watch(
    () => !!spec(),
    (isCard) => {
      if (isCard) void kanban.ensureLoaded()
    },
    { immediate: true }
  )

  const live = computed(() => {
    const s = spec()
    return s ? kanban.cardByTaskId(s.taskId) : undefined
  })
  const deleted = computed(() => !!spec() && !live.value && !!kanban.board)
  const title = computed(() => live.value?.title ?? spec()?.snapshot?.title ?? spec()?.taskId ?? '')
  const priority = computed(() => live.value?.priority ?? spec()?.snapshot?.priority ?? 'none')
  const checkRun = computed(() => {
    const s = spec()
    return s ? checks.cardRun(s.taskId) : null
  })
  const failedChecks = computed(() =>
    checkRun.value?.status === 'failed' ? checkRun.value.checks.filter(isFailedResult).length : 0
  )

  /** From → To for a move, as it happened; otherwise the one column the card was in. */
  const columns = computed<KleronCardColumn[]>(() => {
    const s = spec()
    const status = s?.snapshot?.status ?? live.value?.status
    return [s?.from, status].flatMap((id) =>
      id ? [{ title: kanban.columnTitle(id), ...kanbanStatusMeta(id) }] : []
    )
  })

  return { live, deleted, title, priority, checkRun, failedChecks, columns }
}
