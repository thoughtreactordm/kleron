import { useProseFiles } from './useProseFiles'
import { useProseStore } from '@renderer/stores/prose'
import { dockviewApi, resolvePosition } from '@renderer/stores/layout'

export function useProsePanel(): {
  openProse: (filePath: string) => Promise<void>
  openPlan: (content: string, filePath?: string) => Promise<void>
  ensureVisible: () => void
} {
  const { openDoc } = useProseFiles()
  const proseStore = useProseStore()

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

  /**
   * Open an agent plan as a loose tab (spec D13), saved into a pin with
   * Save to…. A readable plan file is opened as itself; otherwise the tab is
   * untitled and holds `content`.
   */
  async function openPlan(content: string, filePath?: string): Promise<void> {
    let text: string | null = null
    if (filePath) {
      try {
        text = await window.api.fsReadFile(filePath)
      } catch {
        // Deleted, or outside the workspace: fall back to the plan as sent.
      }
    }
    proseStore.openTab({
      id: crypto.randomUUID(),
      filename: text !== null ? (filePath!.split(/[\\/]/).pop() ?? 'plan.md') : '',
      filepath: text !== null ? filePath! : '',
      title: 'Agent Plan',
      isDirty: false,
      content: text ?? content
    })
    ensureVisible()
  }

  return { openProse, openPlan, ensureVisible }
}
