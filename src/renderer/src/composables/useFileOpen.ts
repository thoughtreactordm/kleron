import { useMarkdownPanel } from '@renderer/composables/useMarkdownPanel'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import { useMediaPanel, isMediaPath } from '@renderer/composables/useMediaPanel'

/**
 * Central file open routing (M1 — WS-E; wiki routing added 0.9 — B1;
 * media routing added WS9-3):
 * - .md inside `.kleron/`        → WikiPanel (browser-style reader/editor)
 * - .md elsewhere                → MarkdownPanel (TipTap rich editor — unchanged)
 * - image / audio / video        → MediaPanel (display + native playback)
 * - any other file               → EditorPanel (transient or pinned tab)
 */
export interface OpenFileOptions {
  preview?: boolean
  reveal?: { line: number; column: number }
}

/** True when `filepath` lives inside a project's `.kleron/` directory. */
function isKleronMarkdown(filepath: string): boolean {
  const norm = filepath.replace(/\\/g, '/')
  return norm.includes('/.kleron/') || norm.startsWith('.kleron/')
}

export function useFileOpen(): {
  openFile: (filepath: string, options?: OpenFileOptions) => Promise<void>
} {
  const { openMarkdown } = useMarkdownPanel()
  const { openWiki } = useWikiPanel()
  const { openMedia } = useMediaPanel()
  const editorPanel = useEditorPanel()

  async function openFile(filepath: string, options?: OpenFileOptions): Promise<void> {
    const ext = filepath.split('.').pop()?.toLowerCase() ?? ''

    if (ext === 'md') {
      if (isKleronMarkdown(filepath)) {
        openWiki(filepath)
      } else {
        await openMarkdown(filepath)
      }
      return
    }

    if (isMediaPath(filepath)) {
      await openMedia(filepath)
      return
    }

    await editorPanel.openFile(filepath, {
      pin: !(options?.preview ?? true),
      line: options?.reveal?.line
    })
  }

  return { openFile }
}
