import { useAgentRunsStore } from '@renderer/stores/agentRuns'
import ClearRunHistoryModal from '@renderer/components/agents/ClearRunHistoryModal.vue'

/**
 * Confirm, then clear the Agents panel's History section (D13). Shared by the
 * panel's Clear button and the `agents:clear-run-history` palette command.
 */
export function useClearRunHistory(): { requestClearHistory: () => Promise<void> } {
  const agentRunsStore = useAgentRunsStore()
  const overlay = useOverlay()
  const toast = useToast()

  async function requestClearHistory(): Promise<void> {
    // clearHistory removes every run of each History conversation, so count those.
    const count = agentRunsStore.historyGroups.reduce((n, g) => n + g.runs.length, 0)
    if (count === 0) {
      toast.add({ title: 'No run history to clear', icon: 'i-lucide-history', color: 'neutral' })
      return
    }
    const confirmed = await overlay
      .create(ClearRunHistoryModal, { destroyOnClose: true, props: { count } })
      .open()
    if (confirmed !== true) return
    agentRunsStore.clearHistory()
  }

  return { requestClearHistory }
}
