export interface ReviewTab {
  id: string
  filepath: string // absolute path
  title: string // filename for display
  language: string // legacy editor language id
  originalContent: string // content at HEAD (from git:getFileAtRef)
  modifiedContent: string // current on-disk content (from fs:readFile)
  isReviewed: boolean // true once the user navigates to this tab
  /**
   * Unresolved diff chunks the last time this file was open in a DiffTab, or
   * null when it has never been opened.
   *
   * Zero is the strong signal: it means every change in the file was explicitly
   * accepted or reverted, not merely looked at. `unresolvedCount` reads this;
   * `isReviewed` stays the weaker "you have seen it" flag.
   */
  pendingChunks?: number | null
}
