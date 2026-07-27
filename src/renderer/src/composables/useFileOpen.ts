import { useMarkdownPanel } from '@renderer/composables/useMarkdownPanel'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import { useMediaPanel, isMediaPath } from '@renderer/composables/useMediaPanel'
import { useArtifactPanel } from '@renderer/composables/useArtifactPanel'
import { parseArtifactPath } from '@shared/artifacts'

/**
 * Central file open routing (M1 — WS-E; wiki routing added 0.9 — B1;
 * media routing added WS9-3; artifact routing added WS14-10):
 * - inside `.kleron/artifacts/`  → ArtifactPanel (rendered, not raw source)
 * - .md inside `.kleron/`        → WikiPanel (browser-style reader/editor)
 * - .md elsewhere                → MarkdownPanel (TipTap rich editor — unchanged)
 * - image / audio / video        → MediaPanel (display + native playback)
 * - any other file               → EditorPanel (transient or pinned tab)
 */
export interface OpenFileOptions {
  preview?: boolean
  reveal?: { line: number; column: number }
  /**
   * Skip the artifact branch and treat the path as an ordinary file. The
   * explorer's "Open Source in Editor" needs this to reach the raw `vN` markup
   * an artifact directory holds.
   */
  raw?: boolean
  /**
   * Land the caret in the editor once it mounts. Set by open paths the user
   * drove from a dismissable overlay — the command palette — where the next
   * thing they want to do is type. Only honoured by the EditorPanel branch;
   * the wiki, markdown and media panels manage their own focus.
   */
  focus?: boolean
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
  const { openArtifact } = useArtifactPanel()
  const editorPanel = useEditorPanel()

  async function openFile(filepath: string, options?: OpenFileOptions): Promise<void> {
    const ext = filepath.split('.').pop()?.toLowerCase() ?? ''

    // Ahead of the extension checks: an artifact's version files carry ordinary
    // `.html` / `.md` / `.svg` extensions, and every one of them should land in
    // the ArtifactPanel rather than the editor or the wiki.
    if (!options?.raw) {
      const artifact = parseArtifactPath(filepath)
      if (artifact) {
        await openArtifact(artifact)
        return
      }
    }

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
      line: options?.reveal?.line,
      focus: options?.focus
    })
  }

  return { openFile }
}
