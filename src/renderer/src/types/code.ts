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
   * Optional line/column the editor should jump to as soon as the view mounts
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
 * A diff tab shows a before/after comparison on `@codemirror/merge`.
 * `original` is the baseline content (e.g. HEAD), `modified` is the new
 * version (e.g. working copy or agent-proposed change).
 *
 * `readOnly: false` turns it into a review surface: the modified side is
 * editable and each chunk can be accepted (keep modified) or reverted (restore
 * original). Defaults to true — a diff you can only read.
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
  /** When true the modified pane is read-only and chunk controls are hidden */
  readOnly: boolean
  /**
   * Where the modified side can be written. Defaults to `filepath`.
   *
   * `null` marks a buffer-only diff — one where `filepath` is a *label* rather
   * than a location (artifact version comparisons, a before/after reconstructed
   * from a patch). Those have nothing to apply to, so the apply action is
   * withheld instead of silently writing to a path that does not exist.
   */
  applyPath?: string | null
  /**
   * Side-by-side rather than unified rendering. Per-tab so a reviewer can keep
   * one file split and another inline; seeded from `editor.diffLayout`.
   */
  sideBySide: boolean
  /**
   * The modified side came from an editor's unsaved buffer rather than from
   * disk. Surfaced in the toolbar: a diff that quietly compares against
   * something other than the file would make the reviewer's decisions wrong
   * without ever telling them why.
   */
  modifiedFromBuffer: boolean
  /**
   * Set when this diff stands in for an editor tab while an outside change to
   * the file is reviewed. The editor tab is removed for the duration, so there
   * is never a second, stale copy of the file to save over the change; closing
   * or applying the diff swaps the editor back with the modified side as its
   * buffer.
   */
  review?: {
    /** What is on disk now; the restored editor is dirty when it differs. */
    savedContent: string
    /** The editor tab's index, so the swap back lands where it was. */
    slot: number
  }
}

export interface EditorInstance {
  id: string
  tabs: CodeTab[]
  diffTabs: DiffTab[]
  activeTabId: string | null
  activeTabKind: 'editor' | 'diff'
}
