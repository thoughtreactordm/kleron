import { useCodeStore } from '@renderer/stores/code'
import { useAppStore } from '@renderer/stores/app'
import { useLayoutStore } from '@renderer/stores/layout'
import { languageFromExt } from '@renderer/utils/languageFromExt'
import { notifyError } from '@renderer/utils/notifyError'
import { revealFileAction } from '@renderer/utils/revealInFileManager'
import {
  lookupProjectFile,
  resolveProjectFilePath,
  type ProjectFileLookup
} from '@renderer/utils/resolveProjectFilePath'

type MissReason = Extract<ProjectFileLookup, { path: null }>['reason']

/** Why a file could not be opened, saying only what was actually checked. */
function missReason(reason: MissReason, searchedRoots: number): string {
  if (reason === 'outside-workspace') {
    return "It's outside the open workspace, so Kleron can't read it. Add its folder to the workspace to open it."
  }
  if (searchedRoots > 1) return "The file isn't in this chat's worktree or the project folder."
  if (searchedRoots === 1) return "The file doesn't exist in the project folder."
  return "The file doesn't exist."
}

export interface EditorOpenOptions {
  line?: number
  /** 1-based column to land the cursor on (defaults to column 1 when a line is given). */
  column?: number
  pin?: boolean
  /** Supply content directly to skip the fs:readFile IPC (e.g. for files outside the project dir). */
  content?: string
  /** Land the caret in the editor once it mounts. See `codeStore.openFile`. */
  focus?: boolean
  /** Candidate roots for a relative path, tried in order; default `[appStore.currentProject?.path]`. */
  roots?: ReadonlyArray<string | null | undefined>
  /**
   * Open in a new Editor panel beside the current one (Shift+middle-click, Q5).
   * A file already open in a tab is focused there instead: two buffers of one
   * file would drift apart.
   */
  newPanel?: boolean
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
  openFile: (filePath: string, options?: EditorOpenOptions) => Promise<boolean>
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
  const layout = useLayoutStore()

  function ensureVisible(): void {
    layout.ensureInstancePanel(codeStore.activeInstanceId)
  }

  async function openFile(filePath: string, options?: EditorOpenOptions): Promise<boolean> {
    // Editor turned off (WS24-2): the guard explains; nothing lands in a hidden tab.
    if (!layout.guardPanel('editor')) return false
    let resolved: string
    let content: string

    if (options?.content !== undefined) {
      resolved = resolveProjectFilePath(filePath, appStore.currentProject?.path)
      content = options.content
    } else {
      const found = await lookupProjectFile(
        filePath,
        options?.roots ?? [appStore.currentProject?.path]
      )
      if (found.path === null) {
        notifyError({
          title: `Couldn't open ${filePath}`,
          description: missReason(found.reason, found.searchedRoots),
          icon: 'i-lucide-file-x'
        })
        return false
      }
      resolved = found.path
      try {
        content = await window.api.fsReadFile(resolved)
      } catch (err) {
        const path = resolved
        notifyError({
          title: `Couldn't open ${filePath}`,
          error: err,
          icon: 'i-lucide-file-x',
          actions: [
            {
              label: 'Retry',
              icon: 'i-lucide-rotate-ccw',
              // openFile reports its own failures.
              onClick: () => void openFile(filePath, options)
            },
            revealFileAction(path)
          ]
        })
        return false
      }
    }

    const language = languageFromExt(resolved)
    const preview = !(options?.pin ?? false)
    const reveal = options?.line ? { line: options.line, column: options.column ?? 1 } : undefined
    const instanceId =
      options?.newPanel && !codeStore.findTabAcrossInstances(resolved)
        ? layout.addInstancePanel('editor') || undefined
        : undefined
    codeStore.openFile(resolved, content, language, {
      preview,
      reveal,
      focus: options?.focus,
      instanceId
    })
    if (instanceId) codeStore.setActiveInstance(instanceId)
    ensureVisible()
    return true
  }

  function openDiff(
    filePath: string,
    original: string,
    modified: string,
    options?: DiffOpenOptions
  ): void {
    if (!layout.guardPanel('editor')) return
    codeStore.openDiff(filePath, original, modified, {
      readOnly: options?.readOnly ?? true,
      modifiedFromDisk: options?.modifiedFromDisk ?? false,
      ...(options && 'applyPath' in options ? { applyPath: options.applyPath } : {})
    })
    ensureVisible()
  }

  return { openFile, openDiff, ensureVisible }
}
