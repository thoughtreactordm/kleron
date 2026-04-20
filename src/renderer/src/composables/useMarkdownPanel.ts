import { useMarkdownFiles } from './useMarkdownFiles'
import { dockviewApi } from '@renderer/stores/layout'

export function useMarkdownPanel(): {
  openMarkdown: (filePath: string) => Promise<void>
  ensureVisible: () => void
} {
  const { openDoc } = useMarkdownFiles()

  function ensureVisible(): void {
    const api = dockviewApi.value
    if (!api) return
    const panel = api.getPanel('markdown')
    if (panel) {
      panel.api.setActive()
    } else {
      api.addPanel({
        id: 'markdown',
        component: 'markdownPanel',
        title: 'Markdown',
        tabComponent: 'panelTab',
        position: { direction: 'right', referencePanel: 'chat' }
      })
    }
  }

  async function openMarkdown(filePath: string): Promise<void> {
    await openDoc(filePath)
    ensureVisible()
  }

  return { openMarkdown, ensureVisible }
}
