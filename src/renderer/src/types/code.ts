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
   * the builder picker's editable target). Consumed once by
   * `onEditorMount` / `setActive`, then cleared via
   * `codeStore.consumePendingReveal`.
   */
  pendingReveal?: { line: number; column: number } | null
}
