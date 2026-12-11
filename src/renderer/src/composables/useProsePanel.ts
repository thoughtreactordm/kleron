import { useProseFiles } from './useProseFiles'
import { ensureProseFidelityLoaded, useProseStore } from '@renderer/stores/prose'
import { useLayoutStore } from '@renderer/stores/layout'

export function useProsePanel(): {
  openProse: (filePath: string) => Promise<void>
  openPlan: (content: string, filePath?: string) => Promise<void>
  ensureVisible: () => void
} {
  const { openDoc } = useProseFiles()
  const proseStore = useProseStore()
  const layoutStore = useLayoutStore()

  // Routed through the layout store so a programmatic open always lands in the
  // main grid, never an edge rail — see resolvePosition in stores/layout.ts.
  function ensureVisible(): void {
    layoutStore.ensurePanel('prose')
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
    const [, text] = await Promise.all([
      ensureProseFidelityLoaded(),
      filePath
        ? window.api.fsReadFile(filePath).catch(() => {
            // Deleted, or outside the workspace: fall back to the plan as sent.
            return null
          })
        : Promise.resolve(null)
    ])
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
