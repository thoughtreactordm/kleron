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

  // ── Chat tool-permission decisions ───────────────────────────────────────
  const MODE_TOAST: Record<'default' | 'auto' | 'plan', { label: string; icon: string }> = {
    default: { label: 'Permission mode: Default — prompt per tool', icon: 'i-lucide-shield-check' },
    auto: { label: 'Permission mode: Auto — tools run without prompting', icon: 'i-lucide-zap' },
    plan: { label: 'Permission mode: Plan — present a plan first', icon: 'i-lucide-clipboard-list' }
  }

  registerAction('chat:permission-allow', () => {
    const tool = chatStore.allowFocusedPermission()
    if (tool) toast.add({ title: `Allowed ${tool}`, icon: 'i-lucide-check', color: 'success' })
    else toast.add({ title: 'No tool awaiting approval', icon: 'i-lucide-info' })
  })

  registerAction('chat:permission-deny', () => {
    const tool = chatStore.denyFocusedPermission()
    if (tool) toast.add({ title: `Denied ${tool}`, icon: 'i-lucide-x', color: 'warning' })
    else toast.add({ title: 'No tool awaiting approval', icon: 'i-lucide-info' })
  })

  registerAction('chat:permission-allow-always', () => {
    chatStore.allowFocusedAlways()
    toast.add({ title: MODE_TOAST.auto.label, icon: MODE_TOAST.auto.icon })
  })

  registerAction('chat:permission-cycle-mode', () => {
    const mode = chatStore.cyclePermissionMode()
    toast.add({ title: MODE_TOAST[mode].label, icon: MODE_TOAST[mode].icon })
  })
}
