// WikiPanel renderer types, the contract between the read view and the edit view. Each tab carries
// its own back/forward history so wikilink navigation works like a browser. The WikiPanel reads
// and edits every `.kleron/` markdown file, wiki docs and board cards alike.

export type WikiMode = 'read' | 'edit'

/** One WikiPanel instance's tab state (mirrors EditorInstance from code.ts). */
export interface WikiInstance {
  id: string
  tabs: WikiTab[]
  activeTabId: string | null
}

/**
 * `history` is a back/forward stack of absolute file paths; the entry shown is
 * `history[historyIndex]`. Navigating a wikilink pushes a path and drops forward entries. A new
 * unsaved doc holds one empty-string entry until its first save assigns a real path.
 */
export interface WikiTab {
  id: string
  /** Display label — filename base until a view loads real frontmatter title. */
  title: string
  history: string[]
  historyIndex: number
  mode: WikiMode
  /** Unsaved-edits flag; surfaced as the tab's dirty dot. */
  isDirty: boolean
}
