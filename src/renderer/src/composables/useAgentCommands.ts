import { useCommandRegistry } from './useCommandRegistry'
import { useAgentConfig } from './useAgentConfig'
import { useChatStore } from '@renderer/stores/chat'

export function useAgentCommands(): void {
  const { registerAction } = useCommandRegistry()
  const { agents } = useAgentConfig()
  const chatStore = useChatStore()
  const toast = useToast()

  registerAction('pi:cycle-model', () => {
    const piAgents = agents.value.filter((a) => a.brand === 'pi')
    if (piAgents.length === 0) {
      toast.add({
        title: 'No Pi models configured',
        color: 'warning',
        icon: 'i-lucide-alert-triangle'
      })
      return
    }
    const current = chatStore.selectedAgent
    const currentIdx = current ? piAgents.findIndex((a) => a.id === current.id) : -1
    const nextIdx = (currentIdx + 1) % piAgents.length
    chatStore.setSelectedAgent(piAgents[nextIdx])
    toast.add({ title: `Pi: ${piAgents[nextIdx].label}`, icon: 'i-lucide-repeat' })
  })
}
