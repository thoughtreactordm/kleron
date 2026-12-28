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
   * Line and column the editor jumps to once the view mounts, set when a source-jump action opens
   * a file. Consumed once by `onEditorMount` / `setActive`, then cleared via
   * `codeStore.consumePendingReveal`.
   */
  pendingReveal?: { line: number; column: number } | null
  /**
   * Take keyboard focus once the view mounts. Set by opens driven from elsewhere, such as the
   * command palette, where landing ready to type is the point. A pending reveal focuses on its
   * own, so this matters only for a plain open. Consumed once via `codeStore.consumePendingFocus`.
   */
  pendingFocus?: boolean
}

/**
 * A diff tab compares `original` (e.g. HEAD) with `modified` (working copy or agent proposal) on
 * `@codemirror/merge`. `readOnly: false` makes the modified side editable with per-chunk accept or
 * revert. Defaults to true.
 */
export interface DiffTab {
  id: string
  kind: 'diff'
  filepath: string
  title: string
  language: string
  original: string
  modified: string
  readOnly: boolean
  /**
   * Where the modified side is written; defaults to `filepath`. `null` marks a buffer-only diff,
   * where `filepath` is a label rather than a location (artifact versions, reconstructed patches),
   * so the apply action is withheld instead of writing to a path that does not exist.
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
   * Set when this diff stands in for an editor tab while an outside change is reviewed. The editor
   * tab is removed meanwhile, so no stale copy can be saved over the change; closing or applying
   * the diff restores the editor with the modified side as its buffer.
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
