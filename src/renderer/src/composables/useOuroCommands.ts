import { useCommandRegistry } from './useCommandRegistry'
import { getActiveOuroCheckpoint, ouroCheckpointDecision } from './useOuroCheckpoint'
import { requestOuroTemplatePicker } from './useOuroTemplateRequest'
import { useWikiPanel } from './useWikiPanel'
import { useAppStore } from '@renderer/stores/app'
import { useLayoutStore } from '@renderer/stores/layout'

const OURO_WIKI_DOC = 'ouro'

/**
 * Palette / shortcut actions for Ouro (LM-15 checkpoints + LM-21 templates/docs).
 */
export function useOuroCommands(): void {
  const toast = useToast()
  const appStore = useAppStore()
  const layoutStore = useLayoutStore()
  const { openWiki } = useWikiPanel()
  const { registerAction } = useCommandRegistry()

  registerAction('ouro:new-from-template', () => {
    if (!appStore.currentProject) {
      toast.add({
        title: 'Open a project first',
        description: 'Loop templates are written into .kleron/loops/.',
        icon: 'i-lucide-folder-open',
        color: 'warning'
      })
      return
    }
    layoutStore.ensurePanel('ouro')
    requestOuroTemplatePicker()
  })

  registerAction('ouro:open-docs', () => {
    if (!appStore.currentProject) {
      toast.add({
        title: 'Open a project first',
        description: 'Ouro docs live in .kleron/wiki/ouro.md.',
        icon: 'i-lucide-folder-open',
        color: 'warning'
      })
      return
    }
    openWiki(`${appStore.currentProject.path}/.kleron/wiki/${OURO_WIKI_DOC}.md`)
  })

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
