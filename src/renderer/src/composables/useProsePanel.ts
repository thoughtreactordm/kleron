import { useProseFiles } from './useProseFiles'
import { dockviewApi, resolvePosition } from '@renderer/stores/layout'

export function useProsePanel(): {
  openProse: (filePath: string) => Promise<void>
  ensureVisible: () => void
} {
  const { openDoc } = useProseFiles()

  function ensureVisible(): void {
    const api = dockviewApi.value
    if (!api) return
    const panel = api.getPanel('prose')
    if (panel) {
      panel.api.setActive()
    } else {
      api.addPanel({
        id: 'prose',
        component: 'prosePanel',
        title: 'Prose',
        tabComponent: 'panelTab',
        position: resolvePosition(api, 'right')
      })
    }
  }

  async function openProse(filePath: string): Promise<void> {
    await openDoc(filePath)
    ensureVisible()
  }

  return { openProse, ensureVisible }
}
