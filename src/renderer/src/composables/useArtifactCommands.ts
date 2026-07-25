import { useCommandRegistry } from './useCommandRegistry'
import { useArtifactPanel } from './useArtifactPanel'
import { dockviewApi } from '@renderer/stores/layout'
import { useAppStore } from '@renderer/stores/app'

/**
 * Wire the palette-only Artifact commands (WS14-3). Artifact panels are
 * normally opened by an agent publishing one, so these are the manual escape
 * hatches: reopen the newest artifact, and clear the panels away in bulk.
 */
export function useArtifactCommands(): void {
  const appStore = useAppStore()
  const { openLatestArtifact } = useArtifactPanel()
  const toast = useToast()
  const { registerAction } = useCommandRegistry()

  registerAction('artifact:open-latest', () => {
    if (!appStore.currentProject) {
      toast.add({ title: 'No project open', color: 'warning', icon: 'i-lucide-alert-triangle' })
      return
    }
    void openLatestArtifact().then((opened) => {
      if (!opened) {
        toast.add({
          title: 'No artifacts yet',
          description: 'Ask an agent to create one and it will open here.',
          color: 'neutral',
          icon: 'i-lucide-shapes'
        })
      }
    })
  })

  registerAction('artifact:close-all', () => {
    const api = dockviewApi.value
    if (!api) return
    for (const panel of api.panels.filter((p) => p.id.startsWith('artifact-'))) {
      api.removePanel(panel)
    }
  })
}
