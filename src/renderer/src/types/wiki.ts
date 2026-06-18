// ---------------------------------------------------------------------------
// WikiPanel renderer types (B1)
// ---------------------------------------------------------------------------
// The WikiPanel is a browser-style reader/editor for every `.kleron/` markdown
// file (wiki docs AND board cards). Each tab carries its own back/forward
// history so wikilink navigation feels like a browser. These shapes are the
// B1↔B2/B3 contract: the read view (B2) and edit view (B3) mount against an
// active `WikiTab` and drive navigation/dirty state through the store.
// ---------------------------------------------------------------------------

/** Which view body a tab is showing. */
export type WikiMode = 'read' | 'edit'

/** One WikiPanel instance's tab state (mirrors EditorInstance from code.ts). */
export interface WikiInstance {
  id: string
  tabs: WikiTab[]
  activeTabId: string | null
}

/**
 * A single WikiPanel tab.
 *
 * `history` is a back/forward stack of **absolute file paths**; the entry
 * currently displayed is `history[historyIndex]`. Navigating a wikilink pushes
 * a new path (truncating any forward entries); back/forward just move the
 * index. A freshly-created unsaved doc holds a single empty-string entry until
 * its first save (B3) assigns a real path.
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
