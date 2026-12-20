import { useProsePanel } from '@renderer/composables/useProsePanel'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { useEditorPanel, type EditorOpenOptions } from '@renderer/composables/useEditorPanel'
import { useMediaPanel, isMediaPath } from '@renderer/composables/useMediaPanel'
import { useArtifactPanel } from '@renderer/composables/useArtifactPanel'
import { useProsePins } from '@renderer/composables/useProsePins'
import { useAppStore } from '@renderer/stores/app'
import { useSettingsStore } from '@renderer/stores/settings'
import { lookupProjectFile } from '@renderer/utils/resolveProjectFilePath'
import { notifyError } from '@renderer/utils/notifyError'
import { parseArtifactPath } from '@shared/artifacts'

/**
 * Central file open routing (M1 — WS-E; wiki routing added 0.9 — B1;
 * media routing added WS9-3; artifact routing added WS14-10):
 * - inside `.kleron/artifacts/`  → ArtifactPanel (rendered, not raw source)
 * - .md inside `.kleron/`        → WikiPanel (browser-style reader/editor)
 * - .md under a Prose pin        → ProsePanel (TipTap rich editor)
 * - .md elsewhere                → `prose.openIn`: ProsePanel or EditorPanel (WS27-8)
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
  /**
   * Open in a new panel beside the current one where the target's panel takes
   * several instances (Shift+middle-click, Q5). See `EditorOpenOptions.newPanel`.
   */
  newPanel?: boolean
}

/** True when `filepath` lives inside a project's `.kleron/` directory. */
function isKleronMarkdown(filepath: string): boolean {
  const norm = filepath.replace(/\\/g, '/')
  return norm.includes('/.kleron/') || norm.startsWith('.kleron/')
}

function isMarkdownPath(filepath: string): boolean {
  return filepath.split('.').pop()?.toLowerCase() === 'md'
}

export function useFileOpen(): {
  openFile: (filepath: string, options?: OpenFileOptions) => Promise<void>
  openChatFile: (filepath: string, options?: EditorOpenOptions) => Promise<void>
} {
  const { openProse } = useProsePanel()
  const { openWiki } = useWikiPanel()
  const { openMedia } = useMediaPanel()
  const { openArtifact } = useArtifactPanel()
  const { inPin } = useProsePins()
  const settingsStore = useSettingsStore()
  const editorPanel = useEditorPanel()

  /** Where a markdown file opens (spec D14): wiki vault, then pins, then the setting. */
  function markdownTarget(filepath: string): 'wiki' | 'prose' | 'editor' {
    if (isKleronMarkdown(filepath)) return 'wiki'
    if (inPin(filepath)) return 'prose'
    return settingsStore.get('prose.openIn') === 'editor' ? 'editor' : 'prose'
  }

  /** Open a file in the panel its type routes to. Reports its own failures and never rejects. */
  async function openFile(filepath: string, options?: OpenFileOptions): Promise<void> {
    try {
      if (await openInRoutedPanel(filepath, options)) return
    } catch (err) {
      notifyError({
        title: `Couldn't open ${filepath}`,
        error: err,
        icon: 'i-tabler-file-x'
      })
      return
    }
    await editorPanel.openFile(filepath, {
      pin: !(options?.preview ?? true),
      line: options?.reveal?.line,
      column: options?.reveal?.column,
      focus: options?.focus,
      newPanel: options?.newPanel
    })
  }

  /** Artifacts, markdown and media open outside the editor: true when one of them took it. */
  async function openInRoutedPanel(filepath: string, options?: OpenFileOptions): Promise<boolean> {
    const ext = filepath.split('.').pop()?.toLowerCase() ?? ''

    // Ahead of the extension checks: an artifact's version files carry ordinary
    // `.html` / `.md` / `.svg` extensions, and every one of them should land in
    // the ArtifactPanel rather than the editor or the wiki.
    if (!options?.raw) {
      const artifact = parseArtifactPath(filepath)
      if (artifact) {
        await openArtifact(artifact, { newPanel: options?.newPanel })
        return true
      }
    }

    if (ext === 'md') {
      const target = markdownTarget(filepath)
      if (target === 'wiki') {
        openWiki(filepath, { newPanel: options?.newPanel })
        return true
      }
      if (target === 'prose') {
        await openProse(filepath)
        return true
      }
    }

    if (isMediaPath(filepath)) {
      await openMedia(filepath)
      return true
    }
    return false
  }

  /**
   * Open a path a chat wrote. Relative paths resolve against the chat's roots,
   * and markdown follows the same routing as {@link openFile}; everything else
   * opens in the EditorPanel, which reports its own failures. Never rejects.
   */
  async function openChatFile(filepath: string, options?: EditorOpenOptions): Promise<void> {
    if (isMarkdownPath(filepath)) {
      const roots = options?.roots ?? [useAppStore().currentProject?.path]
      try {
        const found = await lookupProjectFile(filepath, roots)
        const target = found.path ? markdownTarget(found.path) : 'editor'
        if (found.path && target !== 'editor') {
          if (target === 'wiki') openWiki(found.path, { newPanel: options?.newPanel })
          else await openProse(found.path)
          return
        }
      } catch (err) {
        notifyError({
          title: `Couldn't open ${filepath}`,
          error: err,
          icon: 'i-tabler-file-x'
        })
        return
      }
    }
    await editorPanel.openFile(filepath, options)
  }

  return { openFile, openChatFile }
}
