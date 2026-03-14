export interface ReviewTab {
  id: string
  filepath: string // absolute path
  title: string // filename for display
  language: string // Monaco language id
  originalContent: string // content at HEAD (from git:getFileAtRef)
  modifiedContent: string // current on-disk content (from fs:readFile)
  isReviewed: boolean // true once user navigates to this tab
}
