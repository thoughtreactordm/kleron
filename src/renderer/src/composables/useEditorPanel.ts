import { useCodeStore } from '@renderer/stores/code'
import { useAppStore } from '@renderer/stores/app'
import { dockviewApi, resolvePosition } from '@renderer/stores/layout'
import { languageFromExt } from '@renderer/utils/languageFromExt'
import { resolveProjectFilePath } from '@renderer/utils/resolveProjectFilePath'

export interface EditorOpenOptions {
  line?: number
  /** 1-based column to land the cursor on (defaults to column 1 when a line is given). */
  column?: number
  pin?: boolean
  /** Supply content directly to skip the fs:readFile IPC (e.g. for files outside the project dir). */
  content?: string
  /** Land the caret in the editor once it mounts. See `codeStore.openFile`. */
  focus?: boolean
}

export interface DiffOpenOptions {
  /**
   * When true the modified pane is read-only (default). Pass false for
   * agent-proposed-change flows where the user needs to edit the modified side
   * and resolve chunks.
   */
  readOnly?: boolean
  /**
   * Where an applied diff is written. Defaults to `filePath`; pass `null` when
   * the path is a display label rather than a location (artifact version
   * comparisons, a before/after reconstructed from a patch) so the apply action
   * is withheld instead of writing somewhere nonexistent.
   */
  applyPath?: string | null
  /**
   * `modified` was read off the working tree. Lets the diff prefer an open
   * editor's unsaved buffer, which is a newer picture of the same file. Do not
   * pass it for agent-proposed content — that is a proposal, not the file.
   */
  modifiedFromDisk?: boolean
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
    const targetId = codeStore.activeInstanceId
    const panel = api.getPanel(targetId)
    if (panel) {
      panel.api.setActive()
    } else {
      const primary = api.getPanel('editor')
      if (primary) {
        primary.api.setActive()
      } else {
        api.addPanel({
          id: 'editor',
          component: 'editorPanel',
          title: 'Editor',
          tabComponent: 'panelTab',
          position: resolvePosition(api, 'right')
        })
      }
    }
  }

  async function openFile(filePath: string, options?: EditorOpenOptions): Promise<void> {
    const resolvedPath = resolveProjectFilePath(filePath, appStore.currentProject?.path)
    const content = options?.content ?? (await window.api.fsReadFile(resolvedPath))
    const language = languageFromExt(resolvedPath)
    const preview = !(options?.pin ?? false)
    const reveal = options?.line ? { line: options.line, column: options.column ?? 1 } : undefined
    codeStore.openFile(resolvedPath, content, language, {
      preview,
      reveal,
      focus: options?.focus
    })
    ensureVisible()
  }

  function openDiff(
    filePath: string,
    original: string,
    modified: string,
    options?: DiffOpenOptions
  ): void {
    codeStore.openDiff(filePath, original, modified, {
      readOnly: options?.readOnly ?? true,
      modifiedFromDisk: options?.modifiedFromDisk ?? false,
      ...(options && 'applyPath' in options ? { applyPath: options.applyPath } : {})
    })
    ensureVisible()
  }

  return { openFile, openDiff, ensureVisible }
}
