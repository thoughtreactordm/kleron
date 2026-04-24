import { useMarkdownPanel } from '@renderer/composables/useMarkdownPanel'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'

/**
 * Central file open routing (M1 — WS-E):
 * - .md  → MarkdownPanel
 * - any other file → EditorPanel (transient or pinned tab)
 */
export interface OpenFileOptions {
  preview?: boolean
  reveal?: { line: number; column: number }
}

export function useFileOpen(): {
  openFile: (filepath: string, options?: OpenFileOptions) => Promise<void>
} {
  const { openMarkdown } = useMarkdownPanel()
  const editorPanel = useEditorPanel()

  async function openFile(filepath: string, options?: OpenFileOptions): Promise<void> {
    const ext = filepath.split('.').pop()?.toLowerCase() ?? ''

    if (ext === 'md') {
      await openMarkdown(filepath)
      return
    }

    await editorPanel.openFile(filepath, {
      pin: !(options?.preview ?? true),
      line: options?.reveal?.line
    })
  }

  return { openFile }
}
