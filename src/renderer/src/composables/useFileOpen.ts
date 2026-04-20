import { useMarkdownPanel } from '@renderer/composables/useMarkdownPanel'

/**
 * Central file open routing (M1 — WS-E):
 * - .md  → MarkdownPanel (via useMarkdownPanel)
 * - any other file → open in the OS default / external editor via editor:openExternal IPC
 *
 * Single-click vs double-click distinction is preserved in the options
 * signature for forward-compatibility, but the external editor does not
 * distinguish between transient and pinned opens.
 */
export interface OpenFileOptions {
  preview?: boolean
  /**
   * Optional 1-based (line, column) hint for editors that support deep links.
   * Not used by the current external-editor path but kept for API stability.
   */
  reveal?: { line: number; column: number }
}

export function useFileOpen(): {
  openFile: (filepath: string, options?: OpenFileOptions) => Promise<void>
} {
  const { openMarkdown } = useMarkdownPanel()

  async function openFile(filepath: string, options?: OpenFileOptions): Promise<void> {
    void options // single-click (preview) vs double-click (pin) reserved for future EditorPanel integration
    const ext = filepath.split('.').pop()?.toLowerCase() ?? ''

    if (ext === 'md') {
      openMarkdown(filepath)
      return
    }

    await window.api.editorOpenExternal(filepath)
  }

  return { openFile }
}
