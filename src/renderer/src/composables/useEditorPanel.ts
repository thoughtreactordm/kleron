import { useCodeStore } from '@renderer/stores/code'
import { useAppStore } from '@renderer/stores/app'
import { dockviewApi } from '@renderer/stores/layout'
import { languageFromExt } from '@renderer/utils/languageFromExt'
import { resolveProjectFilePath } from '@renderer/utils/resolveProjectFilePath'

export interface EditorOpenOptions {
  line?: number
  /** 1-based column to land the cursor on (defaults to column 1 when a line is given). */
  column?: number
  pin?: boolean
  /** Supply content directly to skip the fs:readFile IPC (e.g. for files outside the project dir). */
  content?: string
}

export interface DiffOpenOptions {
  /**
   * When true the modified pane is read-only (default). Pass false for
   * agent-proposed-change flows where the user needs to edit the modified side.
   */
  readOnly?: boolean
}

export function useEditorPanel(): {
  openFile: (filePath: string, options?: EditorOpenOptions) => Promise<void>
  openDiff: (
    filePath: string,
    original: string,
    modified: string,
    options?: DiffOpenOptions
  ) => void
  ensureVisible: () => void
} {
  const codeStore = useCodeStore()
  const appStore = useAppStore()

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
    const resolvedPath = resolveProjectFilePath(filePath, appStore.currentProject?.path)
    const content = options?.content ?? (await window.api.fsReadFile(resolvedPath))
    const language = languageFromExt(resolvedPath)
    const preview = !(options?.pin ?? false)
    const reveal = options?.line ? { line: options.line, column: options.column ?? 1 } : undefined
    codeStore.openFile(resolvedPath, content, language, { preview, reveal })
    ensureVisible()
  }

  /**
   * Open a diff tab in EditorPanel comparing `original` (e.g. HEAD content)
   * with `modified` (e.g. working-copy content or an agent-proposed change).
   *
   * If a diff tab for the same `filePath` is already open its content is
   * updated in-place and the tab is re-activated.
   *
   * @param filePath  Absolute path to the file being diffed (used for tab title and language detection)
   * @param original  The baseline ("before") content
   * @param modified  The new ("after") content
   * @param options   `readOnly` (default `true`) — set to `false` for agent-proposed changes
   */
  function openDiff(
    filePath: string,
    original: string,
    modified: string,
    options?: DiffOpenOptions
  ): void {
    codeStore.openDiff(filePath, original, modified, { readOnly: options?.readOnly ?? true })
    ensureVisible()
  }

  return { openFile, openDiff, ensureVisible }
}
