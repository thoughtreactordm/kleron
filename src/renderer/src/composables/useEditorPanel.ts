import { useCodeStore } from '@renderer/stores/code'
import { dockviewApi } from '@renderer/stores/layout'
import { languageFromExt } from '@renderer/utils/languageFromExt'

export interface EditorOpenOptions {
  line?: number
  pin?: boolean
}

export function useEditorPanel(): {
  openFile: (filePath: string, options?: EditorOpenOptions) => Promise<void>
  ensureVisible: () => void
} {
  const codeStore = useCodeStore()

  function ensureVisible(): void {
    const api = dockviewApi.value
    if (!api) return
    const panel = api.getPanel('editor')
    if (panel) {
      panel.api.setActive()
    } else {
      api.addPanel({
        id: 'editor',
        component: 'editorPanel',
        title: 'Editor',
        tabComponent: 'panelTab',
        position: { direction: 'right', referencePanel: 'chat' }
      })
    }
  }

  async function openFile(filePath: string, options?: EditorOpenOptions): Promise<void> {
    const content = await window.api.fsReadFile(filePath)
    const language = languageFromExt(filePath)
    const preview = !(options?.pin ?? false)
    const reveal = options?.line ? { line: options.line, column: 1 } : undefined
    codeStore.openFile(filePath, content, language, { preview, reveal })
    ensureVisible()
  }

  return { openFile, ensureVisible }
}
