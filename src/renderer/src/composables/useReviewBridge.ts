import { watch } from 'vue'
import { useTerminalStore } from '@renderer/stores/terminal'
import { handleAgentTerminalExit } from '@renderer/reviewBridgeHandler'

/**
 * Registers backup triggers for the review bridge.
 * Primary trigger is the terminal store (when it handles agent exit).
 * These listeners handle edge cases (IPC before store updates, tab removal).
 */
export function useReviewBridge(): { unsubscribe: () => void } {
  const terminalStore = useTerminalStore()

  const stopWatcher = watch(
    () => terminalStore.allTabs.map((t) => ({ id: t.id, agentId: t.agentId })),
    (tabs, prevTabs) => {
      if (prevTabs) {
        for (const prev of prevTabs) {
          if (prev.agentId && !tabs.some((t) => t.id === prev.id)) {
            handleAgentTerminalExit(prev.id)
          }
        }
      }
    }
  )

  const unsubscribeIpc = window.api.onTerminalExit(({ id }) => {
    const tab = terminalStore.allTabs.find((t) => t.id === id)
    if (tab?.agentId) handleAgentTerminalExit(id)
  })

  function unsubscribe(): void {
    unsubscribeIpc()
    stopWatcher()
  }

  return { unsubscribe }
}
