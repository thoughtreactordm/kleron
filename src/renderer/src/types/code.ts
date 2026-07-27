export interface CodeTab {
  id: string
  filepath: string
  title: string
  language: string
  content: string
  savedContent: string
  isDirty: boolean
  preview: boolean
  /**
   * Optional line/column the editor should jump to as soon as Monaco mounts
   * for this tab. Set when opening a file from a source-jump action (e.g.
   * the preview picker's editable target). Consumed once by
   * `onEditorMount` / `setActive`, then cleared via
   * `codeStore.consumePendingReveal`.
   */
  pendingReveal?: { line: number; column: number } | null
  /**
   * Take keyboard focus as soon as the view mounts. Set by open paths the user
   * drove from somewhere else in the UI — the command palette, most visibly —
   * where landing in the editor ready to type is the whole point. A pending
   * reveal focuses on its own, so this only matters for a plain open. Consumed
   * once via `codeStore.consumePendingFocus`.
   */
  pendingFocus?: boolean
}

/**
 * A diff tab shows a before/after comparison using Monaco's diff editor.
 * `original` is the baseline content (e.g. HEAD), `modified` is the new
 * version (e.g. working copy or agent-proposed change).
 *
 * `readOnly: false` enables agent-proposed-change flows where the user can
 * accept edits. Defaults to true (Git diff, read-only inspection).
 */
export interface DiffTab {
  id: string
  /** Discriminator so components can branch on tab kind */
  kind: 'diff'
  filepath: string
  title: string
  language: string
  original: string
  modified: string
  /** When true the modified pane is read-only (default for Git diffs) */
  readOnly: boolean
}

export interface EditorInstance {
  id: string
  tabs: CodeTab[]
  diffTabs: DiffTab[]
  activeTabId: string | null
  activeTabKind: 'editor' | 'diff'
}
