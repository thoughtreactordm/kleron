import { useCommandRegistry } from './useCommandRegistry'
import { getActiveOuroCheckpoint, ouroCheckpointDecision } from './useOuroCheckpoint'

/**
 * Palette / shortcut actions for Ouro checkpoint gates (LM-15).
 * No-ops unless the Ouro panel has an active paused gate.
 */
export function useOuroCommands(): void {
  const toast = useToast()
  const { registerAction } = useCommandRegistry()

  registerAction('ouro:checkpoint-approve', async () => {
    const ok = await ouroCheckpointDecision('approve')
    if (!ok) {
      toast.add({
        title: 'No Ouro checkpoint pending',
        icon: 'i-lucide-info',
        color: 'neutral'
      })
      return
    }
    toast.add({
      title: 'Checkpoint approved',
      icon: 'i-lucide-check',
      color: 'success'
    })
  })

  registerAction('ouro:checkpoint-reject', async () => {
    const ok = await ouroCheckpointDecision('reject')
    if (!ok) {
      toast.add({
        title: 'No Ouro checkpoint pending',
        icon: 'i-lucide-info',
        color: 'neutral'
      })
      return
    }
    toast.add({
      title: 'Checkpoint rejected',
      icon: 'i-lucide-x',
      color: 'warning'
    })
  })

  registerAction('ouro:alarm-dismiss', () => {
    const handle = getActiveOuroCheckpoint()
    if (!handle?.alarmOpen.value) {
      toast.add({
        title: 'No Ouro alarm open',
        icon: 'i-lucide-info',
        color: 'neutral'
      })
      return
    }
    handle.dismissAlarm()
  })
}
