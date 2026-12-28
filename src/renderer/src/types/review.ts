export interface ReviewTab {
  id: string
  filepath: string // absolute path
  title: string // filename for display
  language: string // legacy editor language id
  originalContent: string // content at HEAD (from git:getFileAtRef)
  modifiedContent: string // current on-disk content (from fs:readFile)
  isReviewed: boolean // true once the user navigates to this tab
  /**
   * Unresolved diff chunks the last time this file was open in a DiffTab, or null if it never was.
   * Zero means every change was explicitly accepted or reverted, not merely looked at.
   * `unresolvedCount` reads this; `isReviewed` stays the weaker flag.
   */
  pendingChunks?: number | null
}
